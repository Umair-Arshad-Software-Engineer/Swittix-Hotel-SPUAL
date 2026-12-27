const { Op } = require('sequelize');
const { Leave } = require('../models');
const { today } = require('./time');

const LIMIT_FIELD = { annual: 'annualLeaveDays', casual: 'casualLeaveDays', sick: 'sickLeaveDays' };

/**
 * What is left of each leave type in the year (and month, for short leave) of `date`.
 * Pending requests count too, so nobody can ask for the same day twice.
 */
async function leaveBalance(user, date = today(), transaction) {
  const [year, month] = [date.slice(0, 4), date.slice(0, 7)];
  const leaves = await Leave.findAll({
    where: { userId: user.id, status: ['pending', 'approved'], startDate: { [Op.between]: [`${year}-01-01`, `${year}-12-31`] } },
    transaction,
  });
  const balance = {};
  for (const [type, field] of Object.entries(LIMIT_FIELD)) {
    const ofType = leaves.filter((l) => l.type === type);
    const used = ofType.filter((l) => l.status === 'approved').reduce((s, l) => s + l.days, 0);
    const pending = ofType.filter((l) => l.status === 'pending').reduce((s, l) => s + l.days, 0);
    balance[type] = { total: user[field], used, pending, left: Math.max(0, user[field] - used - pending) };
  }
  const short = leaves.filter((l) => l.type === 'short' && l.startDate.startsWith(month));
  const used = short.filter((l) => l.status === 'approved').length;
  const pending = short.length - used;
  balance.short = { total: user.shortLeavesPerMonth, used, pending, left: Math.max(0, user.shortLeavesPerMonth - used - pending) };
  return balance;
}

module.exports = leaveBalance;
