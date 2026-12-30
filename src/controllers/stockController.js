const { Op } = require('sequelize');
const { sequelize, StockCategory, StockRequest, User } = require('../models');
const { ROLES } = require('../config/roles');
const { brief } = require('../utils/people');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const HISTORY_DAYS = 30;
const include = [{ model: StockCategory, as: 'category', attributes: ['id', 'name'] }, brief('user'), brief('boughtBy')];

/** What is still needed, and what was bought in the last month. The same for everyone. */
exports.list = async (req, res) => {
  const [categories, requests] = await Promise.all([
    StockCategory.findAll({ order: [['name', 'ASC']] }),
    StockRequest.findAll({
      where: { [Op.or]: [{ boughtAt: null }, { boughtAt: { [Op.gte]: new Date(Date.now() - HISTORY_DAYS * 864e5) } }] },
      attributes: { exclude: ['openItem'] }, include, order: [['id', 'DESC']],
    }),
  ]);
  res.json({ categories, requests });
};

exports.create = async (req, res) => {
  const { categoryId, note } = req.data;
  const item = req.data.item.replace(/\s+/g, ' ');
  const category = await StockCategory.findByPk(categoryId);
  if (!category) throw new HttpError(400, 'Choose a category from the list.');
  let id;
  try {
    id = await sequelize.transaction(async (transaction) => {
      const created = await StockRequest.create({ item, note, openItem: item, categoryId, userId: req.user.id }, { transaction });
      const leaders = await User.findAll({ where: { isActive: true, role: ROLES.filter((r) => r !== 'worker'), id: { [Op.ne]: req.user.id } }, attributes: ['id'], transaction });
      await notify(leaders.map((u) => u.id), { type: 'stock', title: `${req.user.name} asked for stock`, body: `${category.name}: ${item}` }, transaction);
      return created.id;
    });
  } catch (err) {
    if (err.name !== 'SequelizeUniqueConstraintError') throw err;
    // The database compares names without minding capitals or accents
    const same = await StockRequest.findOne({ where: { openItem: item }, include: [brief('user')] });
    throw new HttpError(409, same?.user ? `${same.item} is already on the list, from ${same.user.name}.` : 'This item is already on the list.');
  }
  res.status(201).json({ request: await StockRequest.findByPk(id, { include }) });
};

const find = async (id, transaction) => {
  const request = await StockRequest.findByPk(id, { transaction, lock: transaction?.LOCK.UPDATE });
  if (!request) throw new HttpError(404, 'This item was not found. It may have been removed.');
  return request;
};

/** A leader has bought it, so it can be asked for again later */
exports.bought = async (req, res) => {
  await sequelize.transaction(async (transaction) => {
    const request = await find(req.params.id, transaction);
    if (request.boughtAt) throw new HttpError(409, 'This item is already marked as bought.');
    await request.update({ boughtAt: new Date(), boughtById: req.user.id, openItem: null }, { transaction });
    if (request.userId && request.userId !== req.user.id) await notify([request.userId], { type: 'stock', title: 'Your stock request was bought', body: request.item }, transaction);
  });
  res.json({ message: 'Marked as bought.' });
};

exports.remove = async (req, res) => {
  const request = await find(req.params.id);
  if (req.user.role === 'worker' && (request.userId !== req.user.id || request.boughtAt)) throw new HttpError(403, 'You can only remove your own requests.');
  await request.destroy();
  res.json({ message: 'Removed.' });
};

exports.addCategory = async (req, res) => res.status(201).json({ category: await StockCategory.create({ name: req.data.name }) });

const findCategory = async (id) => {
  const category = await StockCategory.findByPk(id);
  if (!category) throw new HttpError(404, 'This category was not found.');
  return category;
};

exports.renameCategory = async (req, res) => res.json({ category: await (await findCategory(req.params.id)).update({ name: req.data.name }) });

exports.removeCategory = async (req, res) => {
  const category = await findCategory(req.params.id);
  const open = await StockRequest.count({ where: { categoryId: category.id, boughtAt: null } });
  if (open) throw new HttpError(409, 'Some items in this category are still needed. Mark them as bought or remove them first.');
  await category.destroy();
  res.json({ message: 'Category removed.' });
};
