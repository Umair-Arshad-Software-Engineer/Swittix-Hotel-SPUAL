const { Op } = require('sequelize');
const { sequelize, Leave, User, Shift } = require('../models');
const { rolesBelow, outranks, ROLES } = require('../config/roles');
const { shortLeaveMaxMinutes } = require('../config/env');
const { brief, findManaged } = require('../utils/people');
const { today, addDays, weekday, eachDate, minutesOf, showDate, showTime } = require('../utils/time');
const leaveBalance = require('../utils/leaveBalance');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const SICK_BACKDATE_DAYS = 7;
const LABEL = { annual: 'Annual leave', casual: 'Casual leave', sick: 'Sick leave', unpaid: 'Unpaid leave', short: 'Short leave' };

const describe = (l) => `${LABEL[l.type]}, ${l.type === 'short'
  ? `${showDate(l.startDate)}, ${showTime(l.startTime)} to ${showTime(l.endTime)}`
  : showDate(l.startDate) + (l.endDate !== l.startDate ? ` to ${showDate(l.endDate)}` : '')}`;

exports.list = async (req, res) => {
  const { scope, status, userId } = req.filters;
  const where = status ? { status } : {};
  const user = brief('user', true);
  if (userId && userId !== req.user.id) {
    await findManaged(req.user, userId);
    where.userId = userId;
  } else if (scope === 'team') {
    if (req.user.role === 'worker') throw new HttpError(403, 'Your role does not allow this.');
    user.where = { role: rolesBelow(req.user.role) };
  } else {
    where.userId = req.user.id;
  }
  const leaves = await Leave.findAll({ where, include: [user, brief('reviewedBy')], order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 300 });
  res.json({ leaves });
};

exports.balance = async (req, res) => {
  const { userId } = req.filters;
  const user = userId && userId !== req.user.id ? await findManaged(req.user, userId) : req.user;
  res.json({ balance: await leaveBalance(user) });
};

exports.create = async (req, res) => {
  const { type, reason } = req.data;
  if (req.user.role === 'super_admin') throw new HttpError(403, 'The super admin has no one above to approve leave.');
  const request = { type, reason, userId: req.user.id, startDate: req.data.startDate };

  const earliest = type === 'sick' ? addDays(today(), -SICK_BACKDATE_DAYS) : today();
  if (request.startDate < earliest) {
    throw new HttpError(400, type === 'sick' ? `Sick leave can start at most ${SICK_BACKDATE_DAYS} days ago.` : 'Leave cannot start in the past.');
  }

  if (type === 'short') {
    const { startTime, endTime } = req.data;
    if (!startTime || !endTime) throw new HttpError(400, 'Choose the time you will leave and return.');
    if (req.user.weeklyOffs.includes(weekday(request.startDate))) throw new HttpError(400, 'That is already your weekly day off.');
    const minutes = minutesOf(endTime) - minutesOf(startTime);
    if (minutes <= 0) throw new HttpError(400, 'The return time must be after the leaving time.');
    if (minutes > shortLeaveMaxMinutes) throw new HttpError(400, `Short leave can be at most ${shortLeaveMaxMinutes / 60} hours. Apply for a full day instead.`);
    Object.assign(request, { endDate: request.startDate, startTime, endTime, days: 0 });
  } else {
    request.endDate = req.data.endDate || request.startDate;
    if (request.endDate < request.startDate) throw new HttpError(400, 'The end date is before the start date.');
    if (request.endDate.slice(0, 4) !== request.startDate.slice(0, 4)) throw new HttpError(400, 'Leave across two years needs two requests, one for each year.');
    request.days = eachDate(request.startDate, request.endDate).filter((d) => !req.user.weeklyOffs.includes(weekday(d))).length;
    if (!request.days) throw new HttpError(400, 'That is already your weekly day off.');
  }

  const leave = await sequelize.transaction(async (transaction) => {
    // Lock the person's row so two quick requests cannot both use the last day
    await User.findByPk(req.user.id, { transaction, lock: transaction.LOCK.UPDATE });

    const sameDays = await Leave.findAll({
      where: { userId: req.user.id, status: ['pending', 'approved'], startDate: { [Op.lte]: request.endDate }, endDate: { [Op.gte]: request.startDate } },
      transaction,
    });
    const clash = sameDays.find((l) => l.type !== 'short' || type !== 'short' || (l.startTime < request.endTime && l.endTime > request.startTime));
    if (clash) throw new HttpError(409, `You already have a request for these dates (${describe(clash)}).`);

    const left = (await leaveBalance(req.user, request.startDate, transaction))[type]?.left;
    if (type === 'short' && left < 1) throw new HttpError(400, 'You have no short leaves left this month.');
    if (type !== 'short' && left !== undefined && request.days > left) {
      throw new HttpError(400, `This needs ${request.days} days and you have ${left} left.`);
    }

    const created = await Leave.create(request, { transaction });
    const approvers = await User.findAll({
      where: { isActive: true, role: ROLES.filter((role) => outranks({ role }, req.user)) }, transaction,
    });
    await notify(approvers.map((u) => u.id), { type: 'leave', title: `${req.user.name} asked for leave`, body: describe(created) }, transaction);
    return created;
  });
  res.status(201).json({ leave });
};

/** Approve or reject. Only someone above the person who asked can do it. */
exports.review = async (req, res) => {
  const { status, note } = req.data;
  const result = await sequelize.transaction(async (transaction) => {
    const leave = await Leave.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!leave) throw new HttpError(404, 'This request was not found.');
    await findManaged(req.user, leave.userId, { transaction });
    if (leave.status !== 'pending') throw new HttpError(409, `This request is already ${leave.status}.`);
    await leave.update({ status, reviewNote: note, reviewedById: req.user.id, reviewedAt: new Date() }, { transaction });

    // Someone on leave for the day should not stay on the rota
    let removedShifts = 0;
    if (status === 'approved' && leave.type !== 'short') {
      const from = leave.startDate > today() ? leave.startDate : today();
      removedShifts = await Shift.destroy({ where: { userId: leave.userId, date: { [Op.between]: [from, leave.endDate] } }, transaction });
    }
    await notify([leave.userId], { type: 'leave', title: `Leave ${status}`, body: describe(leave) + (note ? `. ${note}` : '') }, transaction);
    return { leave, removedShifts };
  });
  res.json(result);
};

exports.cancel = async (req, res) => {
  const leave = await Leave.findByPk(req.params.id);
  if (!leave || leave.userId !== req.user.id) throw new HttpError(404, 'This request was not found.');
  if (!['pending', 'approved'].includes(leave.status)) throw new HttpError(409, `This request is already ${leave.status}.`);
  if (leave.status === 'approved' && leave.startDate <= today()) throw new HttpError(409, 'This leave has already started. Talk to your manager.');
  const reviewer = leave.status === 'approved' ? leave.reviewedById : null;
  await leave.update({ status: 'cancelled' });
  if (reviewer) await notify([reviewer], { type: 'leave', title: `${req.user.name} cancelled leave`, body: describe(leave) });
  res.json({ leave });
};
