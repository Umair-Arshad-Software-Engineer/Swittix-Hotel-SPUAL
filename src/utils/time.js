const { timezone } = require('../config/env');

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: timezone, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

/** Date -> { date: 'YYYY-MM-DD', time: 'HH:mm' } in the restaurant's time zone */
function toLocal(date = new Date()) {
  const p = Object.fromEntries(formatter.formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** 'YYYY-MM-DD' + 'HH:mm' in the restaurant's time zone -> Date */
function toUtc(date, time) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let guess = wanted;
  for (let i = 0; i < 2; i += 1) {
    const l = toLocal(new Date(guess));
    guess += wanted - Date.parse(`${l.date}T${l.time}:00Z`);
  }
  return new Date(guess);
}

const today = () => toLocal().date;

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday */
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

function eachDate(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Start and end of a shift. An end at or before the start is on the next day. */
function shiftWindow({ date, startTime, endTime }) {
  const endDate = minutesOf(endTime) <= minutesOf(startTime) ? addDays(date, 1) : date;
  return { start: toUtc(date, startTime), end: toUtc(endDate, endTime) };
}

const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000));

/** For messages: 'Mon 28 Dec' and '2:00 PM' */
const showDate = (date) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  .format(new Date(`${date}T00:00:00Z`)).replace(',', '');
const showTime = (time) => `${((Number(time.slice(0, 2)) + 11) % 12) + 1}${time.slice(2)} ${time < '12:00' ? 'AM' : 'PM'}`;

module.exports = {
  showDate, showTime,
  toLocal, toUtc, today, addDays, weekday, eachDate, minutesOf, shiftWindow, minutesBetween,
};
