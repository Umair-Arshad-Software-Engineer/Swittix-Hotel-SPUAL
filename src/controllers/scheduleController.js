// Building the weekly schedule: drafts, publishing, copying a week, autofill, and finding someone to cover a shift
const { Op } = require('sequelize');
const { sequelize, Shift, ShiftRequest, CoverRequest, StaffNeed, Position, User } = require('../models');
const { ROLES, outranks, rolesBelow } = require('../config/roles');
const { brief, findManaged } = require('../utils/people');
const { today, addDays, weekday, eachDate, shiftWindow, showDate, showTime } = require('../utils/time');
const Planner = require('../utils/planner');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

const describe = (s) => `${showDate(s.date)}, ${showTime(s.startTime)} to ${showTime(s.endTime)}`;
const person = ({ id, name, role, position }) => ({ id, name, role, position });

const draftsOf = (leader, { from, to }, transaction) => Shift.findAll({
  where: { published: false, date: { [Op.between]: [from, to] } },
  include: [{ ...brief('user', true), where: { role: rolesBelow(leader.role) } }],
  order: [['date', 'ASC']], transaction,
});

/** Shows the drafts in a week to the people who work them */
exports.publish = async (req, res) => {
  const count = await sequelize.transaction(async (transaction) => {
    const drafts = await draftsOf(req.user, req.data, transaction);
    await Shift.update({ published: true }, { where: { id: drafts.map((s) => s.id) }, transaction });
    for (const userId of new Set(drafts.map((s) => s.userId))) {
      const mine = drafts.filter((s) => s.userId === userId && s.date >= today());
      if (!mine.length) continue;
      await notify([userId], {
        type: 'shift',
        title: mine.length === 1 ? 'New shift' : `Your schedule is ready: ${mine.length} shifts`,
        body: mine.length === 1 ? describe(mine[0]) : `${showDate(mine[0].date)} to ${showDate(mine.at(-1).date)}`,
      }, transaction);
    }
    return drafts.length;
  });
  res.json({ published: count });
};

exports.clearDrafts = async (req, res) => {
  const drafts = await draftsOf(req.user, req.filters);
  await Shift.destroy({ where: { id: drafts.map((s) => s.id) } });
  res.json({ removed: drafts.length });
};

/** Copies the week starting `from` onto the week starting `to`, as drafts. Skips anyone who is away or already planned. */
exports.copyWeek = async (req, res) => {
  const { from, to } = req.data;
  const source = await Shift.findAll({
    where: { date: { [Op.between]: [from, addDays(from, 6)] } },
    include: [{ ...brief('user', true), where: { role: rolesBelow(req.user.role), isActive: true } }],
  });
  if (!source.length) throw new HttpError(400, 'There are no shifts to copy in that week.');
  const planner = await Planner.load(req.user, to, addDays(to, 6));
  const shiftBy = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
  const copies = source
    .map((s) => ({ userId: s.userId, date: addDays(s.date, shiftBy), startTime: s.startTime, endTime: s.endTime, area: s.area, note: s.note }))
    .filter((s) => s.date >= today() && !planner.onLeave(s.userId, s.date) && !planner.shifts.some((x) => x.userId === s.userId && x.date === s.date));
  await Shift.bulkCreate(copies.map((s) => ({ ...s, published: false, createdById: req.user.id })));
  res.status(201).json({ created: copies.length, skipped: source.length - copies.length });
};

/** Plans drafts from the staffing needs, sharing the hours fairly. Reports what nobody was free for. */
exports.autofill = async (req, res) => {
  const { to } = req.data;
  const from = req.data.from < today() ? today() : req.data.from;
  if (to < from) throw new HttpError(400, 'This week is already over.');
  const needs = await StaffNeed.findAll({ include: [{ model: Position, as: 'position' }], order: [['startTime', 'ASC'], ['id', 'ASC']] });
  if (!needs.length) throw new HttpError(400, 'First add how many people you need. Then autofill can plan the week.');

  const planner = await Planner.load(req.user, from, to);
  const jobOf = new Map(planner.users.map((u) => [u.id, u.positionId]));
  const made = []; const missing = []; const counted = new Set();
  const slots = [];
  for (const date of eachDate(from, to)) {
    for (const need of needs.filter((n) => n.weekdays.includes(weekday(date)))) {
      const slot = { date, startTime: need.startTime, endTime: need.endTime, area: need.area };
      if (shiftWindow(slot).start <= new Date()) continue;
      // Shifts already planned for this need count towards it, each only once
      const planned = planner.shifts.filter((s) => s.date === date && !counted.has(s.id) && s.startTime === need.startTime
        && s.endTime === need.endTime && jobOf.get(s.userId) === need.positionId && (!need.area || s.area === need.area)).slice(0, need.count);
      planned.forEach((s) => counted.add(s.id));
      for (let i = planned.length; i < need.count; i += 1) slots.push({ slot, need });
    }
  }
  for (const { slot, need } of slots) {
    const [best] = planner.candidates(slot, need.positionId);
    if (best) {
      const shift = { ...slot, userId: best.user.id };
      planner.shifts.push(shift);
      made.push(shift);
    } else {
      const same = missing.find((m) => m.needId === need.id && m.date === slot.date);
      if (same) same.count += 1;
      else missing.push({ needId: need.id, ...slot, position: need.position.name, count: 1 });
    }
  }
  await Shift.bulkCreate(made.map((s) => ({ ...s, published: false, createdById: req.user.id })));
  res.status(201).json({ created: made.length, missing });
};

// ---- Staffing needs

const needWith = { include: [{ model: Position, as: 'position', attributes: ['id', 'name'] }] };

exports.listNeeds = async (req, res) => {
  res.json({ needs: await StaffNeed.findAll({ ...needWith, order: [['startTime', 'ASC'], ['id', 'ASC']] }) });
};

const checkPosition = async (positionId) => {
  if (!(await Position.findByPk(positionId))) throw new HttpError(400, 'Choose a job role from the list.');
};

exports.createNeed = async (req, res) => {
  await checkPosition(req.data.positionId);
  const need = await StaffNeed.create({ ...req.data, createdById: req.user.id });
  res.status(201).json({ need: await StaffNeed.findByPk(need.id, needWith) });
};

const findNeed = async (id) => {
  const need = await StaffNeed.findByPk(id);
  if (!need) throw new HttpError(404, 'This was not found. It may have been removed.');
  return need;
};

exports.updateNeed = async (req, res) => {
  const need = await findNeed(req.params.id);
  await checkPosition(req.data.positionId);
  await need.update(req.data);
  res.json({ need: await StaffNeed.findByPk(need.id, needWith) });
};

exports.removeNeed = async (req, res) => {
  await (await findNeed(req.params.id)).destroy();
  res.json({ message: 'Removed.' });
};

// ---- Someone else takes a shift

async function findShift(req, transaction) {
  const shift = await Shift.findByPk(req.params.id, { include: [brief('user')], transaction });
  if (!shift) throw new HttpError(404, 'This shift was not found.');
  await findManaged(req.user, shift.userId, { transaction });
  return shift;
}

/** Who could take this shift: same job, free that day, fewest hours first */
exports.candidates = async (req, res) => {
  const shift = await findShift(req);
  const planner = await Planner.load(req.user, shift.date, shift.date);
  const found = planner.candidates(shift, shift.user.position?.id).filter((c) => c.user.id !== shift.userId);
  res.json({ candidates: found.map((c) => ({ user: person(c.user), weekMinutes: c.weekMinutes })) });
};

exports.assign = async (req, res) => {
  const { userId } = req.data;
  const shift = await sequelize.transaction(async (transaction) => {
    await Shift.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    const found = await findShift(req, transaction);
    if (found.userId === userId) throw new HttpError(400, 'This person already has the shift.');
    if (shiftWindow(found).start <= new Date()) throw new HttpError(409, 'This shift has already started.');
    const next = await findManaged(req.user, userId, { transaction });
    if (!next.isActive) throw new HttpError(409, `${next.name}'s account is turned off.`);
    if (await Shift.findOne({ where: { userId, date: found.date }, transaction })) throw new HttpError(409, `${next.name} already has a shift on ${showDate(found.date)}.`);
    const planner = await Planner.load(req.user, found.date, found.date);
    if (planner.onLeave(userId, found.date)) throw new HttpError(409, `${next.name} is on leave on ${showDate(found.date)}.`);

    const before = found.user;
    await Shift.update({ userId, remindedAt: null }, { where: { id: found.id }, transaction });
    await CoverRequest.update({ status: 'covered', coveredById: userId }, { where: { shiftId: found.id, status: 'pending' }, transaction });
    await ShiftRequest.update({ status: 'cancelled' }, { where: { shiftId: found.id, status: 'pending' }, transaction });
    if (found.published) {
      await notify([userId], { type: 'shift', title: 'New shift', body: `${describe(found)}, instead of ${before.name}` }, transaction);
      await notify([before.id], { type: 'shift', title: `${next.name} takes your shift`, body: describe(found) }, transaction);
    }
    return found.id;
  });
  res.json({ shift: await Shift.findByPk(shift, { include: [brief('user')] }) });
};

/** "I can't work this shift" */
exports.askCover = async (req, res) => {
  const request = await sequelize.transaction(async (transaction) => {
    const shift = await Shift.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!shift || shift.userId !== req.user.id || !shift.published) throw new HttpError(404, 'This shift was not found.');
    if (shiftWindow(shift).start <= new Date()) throw new HttpError(409, 'This shift has already started.');
    if (await CoverRequest.findOne({ where: { shiftId: shift.id, status: 'pending' }, transaction })) throw new HttpError(409, 'You already asked for someone to cover this shift.');
    const created = await CoverRequest.create({ shiftId: shift.id, userId: req.user.id, reason: req.data.reason }, { transaction });
    const leaders = await User.findAll({ where: { isActive: true, role: ROLES.filter((role) => outranks({ role }, req.user)) }, transaction });
    await notify(leaders.map((u) => u.id), { type: 'shift', title: `${req.user.name} needs cover for a shift`, body: describe(shift) }, transaction);
    return created;
  });
  res.status(201).json({ request });
};

exports.cancelCover = async (req, res) => {
  const [changed] = await CoverRequest.update({ status: 'cancelled' }, { where: { shiftId: req.params.id, userId: req.user.id, status: 'pending' } });
  if (!changed) throw new HttpError(409, 'This request has already been answered or cancelled.');
  res.json({ message: 'Request cancelled.' });
};

exports.rejectCover = async (req, res) => {
  const shift = await findShift(req);
  const [changed] = await CoverRequest.update({ status: 'rejected' }, { where: { shiftId: shift.id, status: 'pending' } });
  if (!changed) throw new HttpError(409, 'This request has already been answered or cancelled.');
  await notify([shift.userId], { type: 'shift', title: 'No cover for your shift', body: `Please work it as planned: ${describe(shift)}` });
  res.json({ message: 'Answered.' });
};

exports.listCover = async (req, res) => {
  const requests = await CoverRequest.findAll({
    where: { status: 'pending' },
    include: [{ ...brief('user', true), where: { role: rolesBelow(req.user.role) } }, { model: Shift, as: 'shift', required: true, where: { date: { [Op.gte]: today() } } }],
    order: [[{ model: Shift, as: 'shift' }, 'date', 'ASC']],
  });
  res.json({ requests });
};
