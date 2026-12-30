// Salaries. Only the super admin sees and changes everyone's; anyone else sees just their own.
const { Op } = require('sequelize');
const { sequelize, User, Position, PayRate, PayAdjustment, PayPayment, Attendance, Shift, Leave } = require('../models');
const { findManaged } = require('../utils/people');
const { today } = require('../utils/time');
const { workOutSalary, monthDays } = require('../utils/salary');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const showMonth = (month) => `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
const showMoney = (cents) => `€${(cents / 100).toFixed(2)}`;

const notLater = (month) => { if (month > today().slice(0, 7)) throw new HttpError(400, 'This month has not started yet.'); };

/** The salary of each of `users` for `month`: as it was paid, or worked out now */
async function salaries(users, month, transaction) {
  const { first, last } = monthDays(month);
  const mine = { userId: users.map((u) => u.id) };
  const inMonth = { ...mine, date: { [Op.between]: [first, last] } };
  const [rates, adjustments, payments, entries, shifts, leaves] = await Promise.all([
    PayRate.findAll({ where: { ...mine, startsOn: { [Op.lte]: last } }, order: [['startsOn', 'ASC']], transaction }),
    PayAdjustment.findAll({ where: { ...mine, month }, order: [['id', 'ASC']], transaction }),
    PayPayment.findAll({ where: { ...mine, month }, transaction }),
    Attendance.findAll({ where: inMonth, transaction }),
    Shift.findAll({ where: { ...inMonth, published: true }, transaction }),
    Leave.findAll({ where: { ...mine, status: 'approved', startDate: { [Op.lte]: last }, endDate: { [Op.gte]: first } }, transaction }),
  ]);
  return users.map((user) => {
    const of = (rows) => rows.filter((r) => r.userId === user.id);
    const now = workOutSalary({
      month, rates: of(rates), entries: of(entries), shifts: of(shifts), leaves: of(leaves), adjustments: of(adjustments), weeklyOffs: user.weeklyOffs,
    });
    const [payment] = of(payments);
    if (!payment) return { ...now, paidAt: null };
    // Hours corrected after payday do not change what was paid, but the super admin should know
    return { ...payment.salary, total: payment.total, paidAt: payment.createdAt, totalNow: now.total };
  });
}

const withJob = { include: [{ model: Position, as: 'position', attributes: ['id', 'name'] }] };

/** Everyone's salary for a month */
exports.list = async (req, res) => {
  const { month } = req.filters;
  notLater(month);
  const users = await User.findAll({ where: { role: { [Op.ne]: 'super_admin' } }, ...withJob, order: [['name', 'ASC']] });
  const worked = await salaries(users, month);
  const people = users.map((user, i) => {
    const { lines, ...salary } = worked[i];
    return { user: { id: user.id, name: user.name, role: user.role, position: user.position }, ...salary, lineCount: lines.length, isActive: user.isActive };
  }).filter((p) => p.isActive || p.lineCount || p.paidAt);
  res.json({ people });
};

exports.mine = async (req, res) => {
  notLater(req.filters.month);
  const [{ totalNow, ...salary }] = await salaries([req.user], req.filters.month);
  res.json({ salary });
};

exports.person = async (req, res) => {
  notLater(req.filters.month);
  const user = await findManaged(req.user, req.params.id, withJob);
  const [[salary], rates] = await Promise.all([salaries([user], req.filters.month), PayRate.findAll({ where: { userId: user.id }, order: [['startsOn', 'DESC']] })]);
  res.json({ salary, rates });
};

/** Sets how someone is paid from a date on. The same date again replaces that row. */
exports.setRate = async (req, res) => {
  const user = await findManaged(req.user, req.params.id);
  const { type, amount, startsOn } = req.data;
  const endsOn = type === 'contract' ? req.data.endsOn : null;
  const [rate, isNew] = await PayRate.findOrCreate({ where: { userId: user.id, startsOn }, defaults: { type, amount, endsOn } });
  if (!isNew) await rate.update({ type, amount, endsOn });
  res.status(201).json({ rate });
};

exports.removeRate = async (req, res) => {
  if (!(await PayRate.destroy({ where: { id: req.params.id } }))) throw new HttpError(404, 'This was not found. It may have been removed.');
  res.json({ message: 'Removed.' });
};

/** Runs `work` while nothing else can change this person's pay */
const locked = (userId, work) => sequelize.transaction(async (transaction) => {
  await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
  return work(transaction);
});
const paidAlready = async (userId, month, transaction) => {
  if (await PayPayment.count({ where: { userId, month }, transaction })) throw new HttpError(409, 'This month is already paid. Undo the payment first.');
};

/** A bonus or a fine for one person in one month */
exports.adjust = async (req, res) => {
  const { userId, month, kind, amount, reason } = req.data;
  notLater(month);
  await findManaged(req.user, userId);
  const adjustment = await locked(userId, async (transaction) => {
    await paidAlready(userId, month, transaction);
    const created = await PayAdjustment.create({ userId, month, kind, amount, reason, createdById: req.user.id }, { transaction });
    await notify([userId], { type: 'pay', title: kind === 'bonus' ? 'You got a bonus' : 'A fine was added to your salary', body: `${showMoney(amount)}, ${showMonth(month)}. ${reason}` }, transaction);
    return created;
  });
  res.status(201).json({ adjustment });
};

exports.removeAdjustment = async (req, res) => {
  const adjustment = await PayAdjustment.findByPk(req.params.id);
  if (!adjustment) throw new HttpError(404, 'This was not found. It may have been removed.');
  const { userId, month, kind, amount } = adjustment;
  await locked(userId, async (transaction) => {
    await paidAlready(userId, month, transaction);
    await adjustment.destroy({ transaction });
    await notify([userId], { type: 'pay', title: kind === 'bonus' ? 'A bonus was removed' : 'A fine was removed', body: `${showMoney(amount)}, ${showMonth(month)}` }, transaction);
  });
  res.json({ message: 'Removed.' });
};

/** Records that a month was paid. `total` is what the super admin saw, so nothing else can be recorded by mistake. */
exports.pay = async (req, res) => {
  const { month, total } = req.data;
  notLater(month);
  const user = await findManaged(req.user, req.params.id);
  await locked(user.id, async (transaction) => {
    await paidAlready(user.id, month, transaction);
    const [{ paidAt, ...salary }] = await salaries([user], month, transaction);
    if (!salary.lines.length) throw new HttpError(400, 'Set how this person is paid first.');
    if (salary.total < 0) throw new HttpError(400, 'The fines are higher than the salary. Change them first.');
    if (salary.total !== total) throw new HttpError(409, 'The salary has just changed. Check it and try again.');
    await PayPayment.create({ userId: user.id, month, total, salary, paidById: req.user.id }, { transaction });
    await notify([user.id], { type: 'pay', title: 'Your salary was paid', body: `${showMoney(total)}, ${showMonth(month)}` }, transaction);
  });
  res.json({ message: 'Marked as paid.' });
};

exports.undoPay = async (req, res) => {
  const user = await findManaged(req.user, req.params.id);
  if (!(await PayPayment.destroy({ where: { userId: user.id, month: req.data.month } }))) throw new HttpError(404, 'This month is not marked as paid.');
  res.json({ message: 'Payment undone.' });
};
