const { Op } = require('sequelize');
const { Shift, Leave, User, Position } = require('../models');
const { rolesBelow } = require('../config/roles');
const { maxWeekHours, minRestHours } = require('../config/env');
const { addDays, weekday, shiftWindow, minutesBetween } = require('./time');

const minutesIn = (shift) => { const w = shiftWindow(shift); return minutesBetween(w.start, w.end); };
const mondayOf = (date) => addDays(date, -((weekday(date) + 6) % 7));

/** Knows who is free. Load it once for a range of dates, then ask about one shift at a time. */
class Planner {
  static async load(leader, from, to) {
    const planner = new Planner();
    planner.users = await User.findAll({
      where: { role: rolesBelow(leader.role), isActive: true },
      include: [{ model: Position, as: 'position', attributes: ['id', 'name'] }], order: [['name', 'ASC']],
    });
    const userId = planner.users.map((u) => u.id);
    // Whole weeks, for the weekly limit, plus a day each side for rest between shifts
    const [start, end] = [addDays(mondayOf(from), -1), addDays(mondayOf(to), 7)];
    [planner.shifts, planner.leaves] = await Promise.all([
      Shift.findAll({ where: { userId, date: { [Op.between]: [start, end] } } }),
      Leave.findAll({ where: { userId, status: 'approved', type: { [Op.ne]: 'short' }, startDate: { [Op.lte]: to }, endDate: { [Op.gte]: from } } }),
    ]);
    return planner;
  }

  weekMinutes(userId, date) {
    const monday = mondayOf(date); const sunday = addDays(monday, 6);
    return this.shifts.filter((s) => s.userId === userId && s.date >= monday && s.date <= sunday).reduce((sum, s) => sum + minutesIn(s), 0);
  }

  onLeave(userId, date) {
    return this.leaves.some((l) => l.userId === userId && l.startDate <= date && l.endDate >= date);
  }

  /** Free for `shift`: no other shift that day, not away, not their day off, rested, and within the weekly hours */
  isFree(user, shift) {
    if (this.onLeave(user.id, shift.date) || user.weeklyOffs.includes(weekday(shift.date))) return false;
    const mine = this.shifts.filter((s) => s.userId === user.id);
    if (mine.some((s) => s.date === shift.date)) return false;
    if (this.weekMinutes(user.id, shift.date) + minutesIn(shift) > maxWeekHours * 60) return false;
    const { start, end } = shiftWindow(shift);
    const rest = minRestHours * 36e5;
    return mine.every((s) => { const w = shiftWindow(s); return w.end.getTime() + rest <= start.getTime() || end.getTime() + rest <= w.start.getTime(); });
  }

  /** Free people with this job, the ones with the fewest hours that week first */
  candidates(shift, positionId) {
    return this.users
      .filter((u) => (positionId ? u.positionId === positionId : u.role !== 'worker') && this.isFree(u, shift))
      .map((user) => ({ user, weekMinutes: this.weekMinutes(user.id, shift.date) }))
      .sort((a, b) => a.weekMinutes - b.weekMinutes || a.user.name.localeCompare(b.user.name));
  }
}

module.exports = Planner;
