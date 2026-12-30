const { Op } = require('sequelize');
const { Attendance, Shift, User, Position } = require('../models');
const { rolesBelow } = require('../config/roles');
const { lateGraceMinutes, autoApproveMinutes } = require('../config/env');
const { brief, findManaged } = require('../utils/people');
const { today, addDays, toUtc, toLocal, shiftWindow, minutesBetween, showDate, showTime } = require('../utils/time');
const HttpError = require('../utils/httpError');
const notify = require('../utils/notify');

// An entry still open after this long means the person forgot to clock out
const FORGOTTEN_MINUTES = 16 * 60;

const lateBy = (shift, clockIn) => {
  if (!shift) return 0;
  const { start, end } = shiftWindow(shift);
  if (clockIn >= end) return 0; // the planned shift is over, so this is extra work, not a late arrival
  const late = minutesBetween(start, clockIn);
  return late > lateGraceMinutes ? late : 0;
};

const findOpen = (userId) => Attendance.findOne({ where: { userId, clockOut: null, needsReview: false }, order: [['clockIn', 'DESC']] });

exports.clockIn = async (req, res) => {
  const now = new Date();
  const userId = req.user.id;
  const open = await findOpen(userId);
  if (open) {
    if (minutesBetween(open.clockIn, now) < FORGOTTEN_MINUTES) throw new HttpError(409, 'You are already clocked in.');
    await open.update({ needsReview: true, note: 'Forgot to clock out' });
  }

  // Someone late for last night's 23:00 shift may arrive after midnight, so check that shift too
  const [yesterdayShift, todayShift] = await Promise.all(
    [addDays(today(), -1), today()].map((date) => Shift.findOne({ where: { userId, date, published: true } })),
  );
  let shift = todayShift;
  if (yesterdayShift) {
    const { start, end } = shiftWindow(yesterdayShift);
    const alreadyWorked = await Attendance.findOne({ where: { userId, date: yesterdayShift.date } });
    if (!alreadyWorked && now >= start && now < end) shift = yesterdayShift;
  }
  if (!shift && !req.user.clockWithoutShift) throw new HttpError(403, 'You have no shift today. Ask your manager to add one.');
  const date = shift ? shift.date : today();

  if (await Attendance.findOne({ where: { userId, date } })) {
    throw new HttpError(409, 'You already have a time entry for this shift. Ask your manager to correct it.');
  }
  const attendance = await Attendance.create({ userId, date, clockIn: now, lateMinutes: lateBy(shift, now) });
  res.status(201).json({ attendance });
};

const breakSoFar = (entry, now) => entry.breakMinutes + (entry.breakStartedAt ? minutesBetween(entry.breakStartedAt, now) : 0);

/** Clocked in and out close enough to the plan that nobody needs to check it */
function isAsPlanned(shift, clockIn, clockOut) {
  if (!shift) return false;
  const { start, end } = shiftWindow(shift);
  const off = (a, b) => Math.abs(new Date(a) - new Date(b)) / 60000;
  return off(clockIn, start) <= autoApproveMinutes && off(clockOut, end) <= autoApproveMinutes;
}

/** Starts a break, or ends the one that is running */
exports.toggleBreak = async (req, res) => {
  const open = await findOpen(req.user.id);
  if (!open) throw new HttpError(409, 'You are not clocked in.');
  const now = new Date();
  await open.update(open.breakStartedAt ? { breakMinutes: breakSoFar(open, now), breakStartedAt: null } : { breakStartedAt: now });
  res.json({ attendance: open });
};

exports.clockOut = async (req, res) => {
  const now = new Date();
  const open = await findOpen(req.user.id);
  if (!open) throw new HttpError(409, 'You are not clocked in.');
  if (minutesBetween(open.clockIn, now) >= FORGOTTEN_MINUTES) {
    await open.update({ needsReview: true, note: 'Forgot to clock out' });
    throw new HttpError(409, 'This entry has been open too long. Ask your manager to enter the right time.');
  }
  const breakMinutes = breakSoFar(open, now);
  const planned = await Shift.findOne({ where: { userId: open.userId, date: open.date, published: true } });
  await open.update({
    clockOut: now, breakMinutes, breakStartedAt: null, workedMinutes: Math.max(0, minutesBetween(open.clockIn, now) - breakMinutes),
    ...(isAsPlanned(planned, open.clockIn, now) && { approvedAt: now }),
  });
  res.json({ attendance: open });
};

exports.list = async (req, res) => {
  const { from, to, userId } = req.filters;
  if (userId && userId !== req.user.id) await findManaged(req.user, userId);
  const attendance = await Attendance.findAll({
    where: { userId: userId || req.user.id, date: { [Op.between]: [from, to] } }, order: [['date', 'DESC']],
  });
  res.json({ attendance });
};

/** Hours worked, late days and missed shifts for each person you manage */
exports.teamSummary = async (req, res) => {
  const { from, to } = req.filters;
  const users = await User.findAll({
    where: { role: rolesBelow(req.user.role) },
    attributes: ['id', 'name', 'role', 'isActive'],
    include: [{ model: Position, as: 'position', attributes: ['id', 'name'] }],
    order: [['name', 'ASC']],
  });
  const where = { userId: users.map((u) => u.id), date: { [Op.between]: [from, to] } };
  const [entries, shifts] = await Promise.all([Attendance.findAll({ where }), Shift.findAll({ where: { ...where, published: true } })]);

  const summary = users.map((user) => {
    const mine = entries.filter((e) => e.userId === user.id);
    const planned = shifts.filter((s) => s.userId === user.id);
    const worked = new Set(mine.map((e) => e.date));
    return {
      user,
      workedMinutes: mine.reduce((sum, e) => sum + e.workedMinutes, 0),
      plannedMinutes: planned.reduce((sum, s) => { const w = shiftWindow(s); return sum + minutesBetween(w.start, w.end); }, 0),
      daysWorked: mine.length,
      lateDays: mine.filter((e) => e.lateMinutes > 0).length,
      missedShifts: planned.filter((s) => !worked.has(s.date) && shiftWindow(s).end < new Date()).length,
      needsReview: mine.filter((e) => e.needsReview).length,
      toApprove: mine.filter((e) => e.clockOut && !e.approvedAt).length,
    };
  }).filter((row) => row.user.isActive || row.daysWorked);
  res.json({ summary });
};

/** Turns the typed times into real moments, minding shifts that run past midnight */
async function workOut(userId, date, { clockIn, clockOut, breakMinutes = 0 }) {
  if (clockIn === clockOut) throw new HttpError(400, 'The clock-in and clock-out times are the same.');
  const shift = await Shift.findOne({ where: { userId, date } });
  let start = toUtc(date, clockIn);
  // For a shift that runs past midnight, an arrival after midnight belongs to the next day
  if (shift && shift.endTime <= shift.startTime && clockIn < shift.endTime) start = toUtc(addDays(date, 1), clockIn);
  if (start > new Date()) throw new HttpError(400, 'The clock-in time is in the future.');

  let end = null;
  if (clockOut) {
    end = toUtc(date, clockOut);
    while (end <= start) end = new Date(end.getTime() + 864e5);
    if (end > new Date()) throw new HttpError(400, 'The clock-out time is in the future.');
  }
  if (end && breakMinutes >= minutesBetween(start, end)) throw new HttpError(400, 'The break is longer than the time worked.');
  return { clockIn: start, clockOut: end, breakMinutes, workedMinutes: end ? minutesBetween(start, end) - breakMinutes : 0, lateMinutes: lateBy(shift, start) };
}

const describe = (date, { clockIn, clockOut }) => `${showDate(date)}, ${showTime(clockIn)}${clockOut ? ` to ${showTime(clockOut)}` : ''}`;

/** A leader adds a day for someone who never clocked in */
exports.create = async (req, res) => {
  const { userId, date, note } = req.data;
  await findManaged(req.user, userId);
  const attendance = await Attendance.create({
    userId, date, ...(await workOut(userId, date, req.data)), note: note || `Added by ${req.user.name}`,
    approvedAt: new Date(), approvedById: req.user.id,
  });
  await notify([userId], { type: 'attendance', title: 'Hours were added for you', body: describe(date, req.data) });
  res.status(201).json({ attendance });
};

/** A leader corrects someone's times */
exports.update = async (req, res) => {
  const entry = await Attendance.findByPk(req.params.id);
  if (!entry) throw new HttpError(404, 'This time entry was not found.');
  await findManaged(req.user, entry.userId);
  if (!req.data.clockOut && (entry.clockOut || entry.needsReview)) throw new HttpError(400, 'Enter the clock-out time.');

  await entry.update({
    ...(await workOut(entry.userId, entry.date, { breakMinutes: entry.breakMinutes, ...req.data })), needsReview: false,
    // A leader who sets both times has checked them
    ...(req.data.clockOut && { breakStartedAt: null, approvedAt: new Date(), approvedById: req.user.id }), note: req.data.note || `Corrected by ${req.user.name}`,
  });
  await notify([entry.userId], { type: 'attendance', title: 'Your hours were corrected', body: describe(entry.date, req.data) });
  res.json({ attendance: entry });
};

const teamEntries = async (leader, { from, to }) => {
  const [entries, shifts] = await Promise.all([
    Attendance.findAll({
      where: { date: { [Op.between]: [from, to] } }, include: [{ ...brief('user', true), where: { role: rolesBelow(leader.role) } }],
      order: [['date', 'DESC'], [{ model: User, as: 'user' }, 'name', 'ASC']],
    }),
    Shift.findAll({ where: { published: true, date: { [Op.between]: [from, to] } } }),
  ]);
  return entries.map((e) => ({ ...e.toJSON(), shift: shifts.find((s) => s.userId === e.userId && s.date === e.date) || null }));
};

/** Every time entry of the team next to what was planned */
exports.timesheets = async (req, res) => res.json({ entries: await teamEntries(req.user, req.filters) });

exports.approve = async (req, res) => {
  const entries = await Attendance.findAll({
    where: { id: req.data.ids, approvedAt: null, clockOut: { [Op.ne]: null } },
    include: [{ ...brief('user', true), where: { role: rolesBelow(req.user.role) } }],
  });
  await Attendance.update({ approvedAt: new Date(), approvedById: req.user.id }, { where: { id: entries.map((e) => e.id) } });
  res.json({ approved: entries.length });
};

/** Spreadsheets run text that starts with = + - or @, so those get a quote mark in front */
const cell = (value) => {
  let text = `${value ?? ''}`;
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const hours = (minutes) => (minutes / 60).toFixed(2);

/** The timesheets as CSV text, for a spreadsheet or payroll */
exports.exportCsv = async (req, res) => {
  const rows = [['Name', 'Job', 'Date', 'Planned start', 'Planned end', 'Clocked in', 'Clocked out', 'Break (minutes)', 'Hours worked', 'Late (minutes)', 'Approved', 'Note']];
  for (const e of (await teamEntries(req.user, req.filters)).reverse()) {
    rows.push([
      e.user.name, e.user.position?.name || e.user.role.replace('_', ' '), e.date, e.shift?.startTime, e.shift?.endTime,
      toLocal(e.clockIn).time, e.clockOut ? toLocal(e.clockOut).time : '', e.breakMinutes, hours(e.workedMinutes), e.lateMinutes,
      e.approvedAt ? 'Yes' : 'No', e.note,
    ]);
  }
  res.json({ csv: rows.map((r) => r.map(cell).join(',')).join('\n'), rows: rows.length - 1 });
};
