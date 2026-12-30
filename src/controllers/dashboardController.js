const { Op } = require('sequelize');
const { Shift, ShiftRequest, Attendance, Leave, TaskAssignment, Notification, User, CoverRequest, Announcement, AnnouncementRead, StockRequest } = require('../models');
const { rolesBelow } = require('../config/roles');
const { brief } = require('../utils/people');
const { today, addDays, shiftWindow } = require('../utils/time');
const leaveBalance = require('../utils/leaveBalance');
const { countUnread } = require('./chatController');

/** The signed-in person's own day */
async function myDay(user) {
  const day = today();
  const now = new Date();
  const [open, upcoming, todayEntry, openTasks, balance] = await Promise.all([
    Attendance.findOne({ where: { userId: user.id, clockOut: null, needsReview: false }, order: [['clockIn', 'DESC']] }),
    Shift.findAll({ where: { userId: user.id, published: true, date: { [Op.gte]: addDays(day, -1) } }, order: [['date', 'ASC']], limit: 5 }),
    Attendance.findOne({ where: { userId: user.id, date: day } }),
    TaskAssignment.count({ where: { userId: user.id, status: ['todo', 'in_progress'] } }),
    leaveBalance(user),
  ]);
  const live = upcoming.filter((s) => shiftWindow(s).end > now);
  // While clocked in, show the shift being worked, even if it began yesterday
  const current = (open && upcoming.find((s) => s.date === open.date)) || live.find((s) => s.date <= day) || upcoming.find((s) => s.date === day) || null;
  return {
    attendance: open || todayEntry,
    shift: current,
    nextShift: live.find((s) => s.id !== current?.id && s.date > day) || null,
    openTasks,
    balance,
  };
}

/** Who is working, late or away today, for a leader */
async function teamDay(leader) {
  const day = today();
  const user = { ...brief('user', true), where: { role: rolesBelow(leader.role), isActive: true } };
  const [people, shifts, entries, onLeave, pendingLeaves, pendingShiftRequests, openTasks, coverRequests, toApprove] = await Promise.all([
    User.count({ where: { role: rolesBelow(leader.role), isActive: true } }),
    Shift.findAll({ where: { date: day, published: true }, include: [user], order: [['startTime', 'ASC']] }),
    Attendance.findAll({ where: { [Op.or]: [{ date: day }, { date: addDays(day, -1), clockOut: null }], needsReview: false }, include: [user] }),
    Leave.findAll({ where: { status: 'approved', startDate: { [Op.lte]: day }, endDate: { [Op.gte]: day } }, include: [user] }),
    Leave.count({ where: { status: 'pending' }, include: [user] }),
    ShiftRequest.count({ where: { status: 'pending' }, include: [user] }),
    TaskAssignment.count({ where: { status: ['todo', 'in_progress'] }, include: [user] }),
    CoverRequest.count({ where: { status: 'pending' }, include: [user, { model: Shift, as: 'shift', required: true, where: { date: { [Op.gte]: day } } }] }),
    Attendance.count({ where: { clockOut: { [Op.ne]: null }, approvedAt: null, date: { [Op.gte]: addDays(day, -31) } }, include: [user] }),
  ]);

  const now = new Date();
  const roster = shifts.map((s) => {
    const entry = entries.find((e) => e.userId === s.userId && e.date === day);
    const { start, end } = shiftWindow(s);
    let state = 'upcoming';
    if (entry) state = entry.clockOut ? 'finished' : 'working';
    else if (now > end) state = 'missed';
    else if (now > start) state = 'not_in';
    return { shift: s, user: s.user, state, lateMinutes: entry?.lateMinutes || 0, clockIn: entry?.clockIn || null };
  });
  // Also show anyone working today without a shift, or still on last night's
  for (const e of entries.filter((x) => !x.clockOut && !(x.date === day && shifts.some((s) => s.userId === x.userId)))) {
    roster.push({ shift: null, user: e.user, state: 'working', lateMinutes: e.lateMinutes, clockIn: e.clockIn });
  }
  return { people, working: entries.filter((e) => !e.clockOut).length, roster, onLeave, pendingLeaves, pendingShiftRequests, openTasks, coverRequests, toApprove };
}

/** The newest announcement of the last week that this person has not read */
async function latestNews(userId) {
  const recent = await Announcement.findAll({
    where: { createdAt: { [Op.gte]: new Date(Date.now() - 7 * 864e5) }, [Op.or]: [{ createdById: null }, { createdById: { [Op.ne]: userId } }] },
    include: [brief('createdBy'), { model: AnnouncementRead, as: 'reads', required: false, where: { userId } }], order: [['id', 'DESC']],
  });
  return recent.find((a) => !a.reads.length) || null;
}

exports.get = async (req, res) => {
  const { role } = req.user;
  const [me, team, unread, unreadMessages, news, stockNeeded] = await Promise.all([
    role === 'super_admin' ? null : myDay(req.user),
    role === 'worker' ? null : teamDay(req.user),
    Notification.count({ where: { userId: req.user.id, readAt: null } }),
    countUnread(req.user.id),
    latestNews(req.user.id),
    StockRequest.count({ where: { boughtAt: null } }),
  ]);
  res.json({ today: today(), me, team, unread, unreadMessages, news, stockNeeded });
};
