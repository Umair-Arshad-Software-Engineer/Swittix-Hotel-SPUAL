const { Announcement, AnnouncementRead, User, sequelize } = require('../models');
const { brief } = require('../utils/people');
const { outranks } = require('../config/roles');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const readers = (announcement) => User.findAll({ where: { isActive: true }, attributes: ['id', 'name', 'role'], order: [['name', 'ASC']] })
  .then((all) => all.filter((u) => u.id !== announcement.createdById));

/** The newest first. Leaders also see how many people have read each one. */
exports.list = async (req, res) => {
  const [found, people] = await Promise.all([
    Announcement.findAll({ include: [brief('createdBy'), { model: AnnouncementRead, as: 'reads', attributes: ['userId'] }], order: [['id', 'DESC']], limit: 100 }),
    User.findAll({ where: { isActive: true }, attributes: ['id'] }),
  ]);
  const active = new Set(people.map((u) => u.id));
  const announcements = found.map((a) => {
    const { reads, ...rest } = a.toJSON();
    const audience = active.size - (active.has(a.createdById) ? 1 : 0);
    return {
      ...rest,
      isRead: a.createdById === req.user.id || reads.some((r) => r.userId === req.user.id),
      ...(req.user.role !== 'worker' && { readCount: reads.filter((r) => active.has(r.userId) && r.userId !== a.createdById).length, audience }),
    };
  });
  res.json({ announcements });
};

exports.create = async (req, res) => {
  const announcement = await sequelize.transaction(async (transaction) => {
    const created = await Announcement.create({ ...req.data, createdById: req.user.id }, { transaction });
    const everyone = await User.findAll({ where: { isActive: true }, attributes: ['id'], transaction });
    await notify(everyone.map((u) => u.id).filter((id) => id !== req.user.id), { type: 'news', title: 'Announcement', body: created.title }, transaction);
    return created;
  });
  res.status(201).json({ announcement });
};

async function find(id) {
  const announcement = await Announcement.findByPk(id, { include: [brief('createdBy')] });
  if (!announcement) throw new HttpError(404, 'This announcement was not found.');
  return announcement;
}

exports.markRead = async (req, res) => {
  const { id } = await find(req.params.id);
  await AnnouncementRead.findOrCreate({ where: { announcementId: id, userId: req.user.id } });
  res.json({ message: 'Read.' });
};

/** Who has and has not read it */
exports.readers = async (req, res) => {
  const announcement = await find(req.params.id);
  const [people, reads] = await Promise.all([readers(announcement), AnnouncementRead.findAll({ where: { announcementId: announcement.id } })]);
  res.json({
    readers: people.map((user) => ({ user, readAt: reads.find((r) => r.userId === user.id)?.createdAt || null })),
  });
};

exports.remove = async (req, res) => {
  const announcement = await find(req.params.id);
  const maker = announcement.createdBy;
  if (req.user.role !== 'super_admin' && maker?.id !== req.user.id && !(maker && outranks(req.user, maker))) {
    throw new HttpError(403, 'Only the person who wrote this, or someone above them, can delete it.');
  }
  await announcement.destroy();
  res.json({ message: 'Announcement deleted.' });
};
