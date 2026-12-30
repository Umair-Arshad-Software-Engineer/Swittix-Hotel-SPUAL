const { addDays, weekday, eachDate, shiftWindow } = require('./time');

const daysBetween = (from, to) => (to < from ? 0 : Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1);
const later = (a, b) => (a > b ? a : b);
const earlier = (a, b) => (a < b ? a : b);
const monthDays = (month) => {
  const first = `${month}-01`;
  const last = addDays(`${addDays(first, 32).slice(0, 7)}-01`, -1);
  return { first, last, count: Number(last.slice(8)) };
};

/**
 * One person's salary for one month, in cents.
 *
 * Monthly:  the full salary. A missed shift, or a day of unpaid leave, takes off one day (salary / days in the month).
 * Contract: the total shared evenly over the days of the contract, so all months together make exactly the total.
 * Daily:    the hourly rate for every approved hour.
 * When the pay changes inside a month, each part counts for its own days. Bonuses and fines are added at the end.
 */
function workOutSalary({ month, rates, entries, shifts, leaves, adjustments, weeklyOffs = [], now = new Date() }) {
  const { first, last, count } = monthDays(month);
  const approved = leaves.filter((l) => l.status === 'approved' && l.type !== 'short');
  const leaveOn = (date) => approved.find((l) => l.startDate <= date && l.endDate >= date);
  const came = new Set(entries.map((e) => e.date));
  const lines = [];
  let unapproved = 0;
  let unapprovedMinutes = 0;
  let current = null;

  const sorted = [...rates].sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1));
  sorted.forEach((rate, i) => {
    const next = sorted[i + 1];
    let end = next ? addDays(next.startsOn, -1) : last;
    if (rate.type === 'contract') end = earlier(end, rate.endsOn);
    const from = later(first, rate.startsOn);
    const to = earlier(last, end);
    if (from > to) return;
    current = rate.type;
    const inside = (date) => date >= from && date <= to;
    const days = daysBetween(from, to);

    if (rate.type === 'monthly') {
      const pay = Math.round((rate.amount * days) / count);
      lines.push({ kind: 'monthly', amount: pay, rate: rate.amount, from, to, days, ofDays: count });
      const missed = shifts.filter((s) => inside(s.date) && !came.has(s.date) && !leaveOn(s.date) && shiftWindow(s).end < now).map((s) => s.date);
      const unpaid = eachDate(from, to).filter((d) => leaveOn(d)?.type === 'unpaid' && !weeklyOffs.includes(weekday(d)) && !came.has(d));
      let left = pay; // never take off more than there is
      for (const [kind, dates] of [['absence', missed], ['unpaid_leave', unpaid]]) {
        const cut = Math.min(left, Math.round((rate.amount * dates.length) / count));
        if (dates.length) lines.push({ kind, amount: -cut, days: dates.length, dates: dates.sort() });
        left -= cut;
      }
    } else if (rate.type === 'contract') {
      const whole = daysBetween(rate.startsOn, rate.endsOn);
      const until = (date) => Math.round((rate.amount * daysBetween(rate.startsOn, date)) / whole);
      lines.push({ kind: 'contract', amount: until(to) - until(addDays(from, -1)), rate: rate.amount, from, to, days, ofDays: whole, startsOn: rate.startsOn, endsOn: rate.endsOn });
    } else {
      const mine = entries.filter((e) => inside(e.date) && (e.clockOut || e.needsReview));
      const minutes = mine.filter((e) => e.approvedAt).reduce((sum, e) => sum + e.workedMinutes, 0);
      const waiting = mine.filter((e) => !e.approvedAt);
      unapproved += waiting.length;
      unapprovedMinutes += waiting.reduce((sum, e) => sum + e.workedMinutes, 0);
      lines.push({ kind: 'daily', amount: Math.round((rate.amount * minutes) / 60), rate: rate.amount, minutes, from, to });
    }
  });

  for (const a of adjustments) lines.push({ kind: a.kind, amount: a.kind === 'fine' ? -a.amount : a.amount, reason: a.reason, id: a.id });
  return { type: current, lines, total: lines.reduce((sum, l) => sum + l.amount, 0), unapproved, unapprovedMinutes };
}

module.exports = { workOutSalary, monthDays };
