const { Op } = require('sequelize');
const { sequelize, Shift, ShiftRequest, Leave, User } = require('../models');
const { rolesBelow, outranks, ROLES } = require('../config/roles');
const { brief, findManaged } = require('../utils/people');
const { shiftWindow, showDate, showTime } = require('../utils/time');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const describe = (date, start, end) => `${showDate(date)}, ${showTime(start)} to ${showTime(end)}`;
const describeOld = (r) => describe(r.oldDate, r.oldStartTime, r.oldEndTime);
const describeNew = (r) => describe(r.newDate, r.newStartTime, r.newEndTime);

/** Fails if the person can't work the new time: it has passed, they have another shift, or they are on leave */
async function checkNewTime(shift, wanted, transaction) {
  if (shiftWindow(wanted).start <= new Date()) throw new HttpError(400, 'The new time has already passed.');
  const other = await Shift.findOne({ where: { userId: shift.userId, date: wanted.date, id: { [Op.ne]: shift.id } }, transaction });
  if (other) throw new HttpError(409, `There is already another shift on ${showDate(wanted.date)}.`);
  const leave = await Leave.findOne({
    where: {
      userId: shift.userId, status: 'approved', type: { [Op.ne]: 'short' },
      startDate: { [Op.lte]: wanted.date }, endDate: { [Op.gte]: wanted.date },
    },
    transaction,
  });
  if (leave) throw new HttpError(409, `There is approved leave on ${showDate(wanted.date)}.`);
}

exports.list = async (req, res) => {
  const user = brief('user', true);
  const where = {};
  if (req.filters.scope === 'team') {
    if (req.user.role === 'worker') throw new HttpError(403, 'Your role does not allow this.');
    user.where = { role: rolesBelow(req.user.role) };
  } else {
    where.userId = req.user.id;
  }
  const requests = await ShiftRequest.findAll({
    where, include: [user, brief('reviewedBy')], order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 200,
  });
  res.json({ requests });
};

exports.create = async (req, res) => {
  const { shiftId, date, startTime, endTime, reason } = req.data;
  const request = await sequelize.transaction(async (transaction) => {
    // Lock the shift so a double tap cannot create two requests
    const shift = await Shift.findByPk(shiftId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!shift || shift.userId !== req.user.id || !shift.published) throw new HttpError(404, 'This shift was not found.');
    if (shiftWindow(shift).start <= new Date()) throw new HttpError(409, 'This shift has already started.');
    if (shift.date === date && shift.startTime === startTime && shift.endTime === endTime) {
      throw new HttpError(400, 'Choose a different day or time.');
    }
    if (await ShiftRequest.findOne({ where: { shiftId, status: 'pending' }, transaction })) {
      throw new HttpError(409, 'You already asked to change this shift. Cancel that request first.');
    }
    await checkNewTime(shift, { date, startTime, endTime }, transaction);

    const created = await ShiftRequest.create({
      shiftId, userId: req.user.id, reason,
      oldDate: shift.date, oldStartTime: shift.startTime, oldEndTime: shift.endTime,
      newDate: date, newStartTime: startTime, newEndTime: endTime,
    }, { transaction });
    const approvers = await User.findAll({
      where: { isActive: true, role: ROLES.filter((role) => outranks({ role }, req.user)) }, transaction,
    });
    await notify(approvers.map((u) => u.id), {
      type: 'shift', title: `${req.user.name} asked to change a shift`, body: `From ${describeOld(created)} to ${describeNew(created)}`,
    }, transaction);
    return created;
  });
  res.status(201).json({ request });
};

/** Approve or reject. Approving moves the shift to the new time. */
exports.review = async (req, res) => {
  const { status, note } = req.data;
  const request = await sequelize.transaction(async (transaction) => {
    const found = await ShiftRequest.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!found) throw new HttpError(404, 'This request was not found. The shift may have been removed.');
    await findManaged(req.user, found.userId, { transaction });
    if (found.status !== 'pending') throw new HttpError(409, `This request is already ${found.status}.`);

    if (status === 'approved') {
      const shift = await Shift.findByPk(found.shiftId, { transaction, lock: transaction.LOCK.UPDATE });
      if (shiftWindow(shift).start <= new Date()) throw new HttpError(409, 'This shift has already started, so it can only be rejected.');
      const wanted = { date: found.newDate, startTime: found.newStartTime, endTime: found.newEndTime };
      await checkNewTime(shift, wanted, transaction);
      await shift.update(wanted, { transaction });
    }
    await found.update({ status, reviewNote: note, reviewedById: req.user.id, reviewedAt: new Date() }, { transaction });
    await notify([found.userId], {
      type: 'shift',
      title: `Shift change ${status}`,
      body: (status === 'approved' ? `Your shift is now ${describeNew(found)}` : `Your shift stays ${describeOld(found)}`) + (note ? `. ${note}` : ''),
    }, transaction);
    return found;
  });
  res.json({ request });
};

exports.cancel = async (req, res) => {
  const [changed] = await ShiftRequest.update(
    { status: 'cancelled' }, { where: { id: req.params.id, userId: req.user.id, status: 'pending' } },
  );
  if (!changed) throw new HttpError(409, 'This request has already been answered or cancelled.');
  res.json({ message: 'Request cancelled.' });
};
