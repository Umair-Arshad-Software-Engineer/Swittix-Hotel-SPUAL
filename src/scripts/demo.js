// Fills an empty restaurant with example people, shifts, hours, leave and tasks.
// For trying the app only. Every demo account uses the password below.
const bcrypt = require('bcryptjs');
const env = require('../config/env');
const setup = require('./setup');
const { sequelize, User, Position, Shift, ShiftRequest, Attendance, Leave, Task, TaskAssignment, TaskItem, StaffNeed, Routine, Announcement, AnnouncementRead, Chat, ChatMember, Message, StockCategory, StockRequest, PayRate, PayAdjustment } = require('../models');
const { today, addDays, weekday, shiftWindow, minutesBetween } = require('../utils/time');

const DEMO_PASSWORD = 'Demo12345';

const PEOPLE = [
  ['Hina Qureshi', '03000000001', 'manager', null, [0]],
  ['Bilal Ahmed', '03000000002', 'manager', null, [1]],
  ['Sana Malik', '03000000003', 'sub_manager', null, [2]],
  ['Usman Tariq', '03000000004', 'worker', 'Bartender', [1]],
  ['Ayesha Noor', '03000000005', 'worker', 'Receptionist', [3, 0]],
  ['Imran Shah', '03000000006', 'worker', 'Cleaner', [4]],
  ['Zara Khan', '03000000007', 'worker', 'Waiter', [2]],
  ['Omar Farooq', '03000000008', 'worker', 'Chef', [1]],
];
const TIMES = {
  Bartender: ['17:00', '01:00', 'Bar'], Receptionist: ['10:00', '18:00', 'Front desk'], Cleaner: ['08:00', '16:00', 'Dining hall'],
  Waiter: ['12:00', '20:00', 'Terrace'], Chef: ['11:00', '19:00', 'Main kitchen'], default: ['10:00', '19:00', 'Floor'],
};

async function demo() {
  if (env.isProduction) throw new Error('Demo data is turned off when NODE_ENV is production.');
  await setup();
  if (await User.count() > 1) throw new Error('There are already people in the database, so nothing was added.');

  const owner = await User.findOne({ where: { role: 'super_admin' } });
  const positions = Object.fromEntries((await Position.findAll()).map((p) => [p.name, p.id]));
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const day = today();
  const now = new Date();
  const people = {};

  for (const [name, phone, role, job, weeklyOffs] of PEOPLE) {
    const user = await User.create({
      name, phone, role, weeklyOffs, positionId: positions[job] || null, passwordHash, mustChangePassword: false,
      joinDate: addDays(day, -400), addedById: role === 'manager' ? owner.id : people['Hina Qureshi'].id,
    });
    people[name] = user;
    const [startTime, endTime, area] = TIMES[job] || TIMES.default;
    for (let i = -14; i <= 7; i += 1) {
      const date = addDays(day, i);
      if (i !== 0 && weeklyOffs.includes(weekday(date))) continue;
      if (name === 'Zara Khan' && i >= 0 && i <= 2) continue; // on leave
      const shift = { userId: user.id, date, startTime, endTime, area, createdById: people['Hina Qureshi'].id };
      await Shift.create(shift);
      const { start, end } = shiftWindow(shift);
      if (i < 0 && end < now) {
        const late = (i + user.id) % 6 === 0 ? 25 : 0;
        const clockIn = new Date(start.getTime() + late * 60000);
        await Attendance.create({ userId: user.id, date, clockIn, clockOut: end, workedMinutes: minutesBetween(clockIn, end), lateMinutes: late });
      }
      // Today: people whose shift has started are in, one of them late and one not here yet
      if (i === 0 && start < now && role !== 'manager' && job !== 'Receptionist') {
        const late = job === 'Chef' ? 20 : 0;
        const clockIn = new Date(start.getTime() + late * 60000);
        const clockOut = end < now ? end : null;
        if (clockIn < now) await Attendance.create({ userId: user.id, date, clockIn, clockOut, workedMinutes: clockOut ? minutesBetween(clockIn, clockOut) : 0, lateMinutes: late });
      }
    }
  }

  const leave = (name, data) => Leave.create({ userId: people[name].id, ...data });
  await leave('Zara Khan', { type: 'annual', startDate: day, endDate: addDays(day, 2), days: 3, reason: 'Family wedding in Lahore', status: 'approved', reviewedById: people['Hina Qureshi'].id, reviewedAt: now });
  const usmanDay = addDays(day, people['Usman Tariq'].weeklyOffs.includes(weekday(addDays(day, 1))) ? 2 : 1);
  await leave('Usman Tariq', { type: 'short', startDate: usmanDay, endDate: usmanDay, startTime: '17:00', endTime: '19:00', reason: 'Dentist appointment' });
  await leave('Omar Farooq', { type: 'casual', startDate: addDays(day, 3), endDate: addDays(day, 3), days: 1, reason: 'Moving house' });

  const omarShift = await Shift.findOne({ where: { userId: people['Omar Farooq'].id, date: addDays(day, 1) } })
    || await Shift.findOne({ where: { userId: people['Omar Farooq'].id, date: addDays(day, 2) } });
  await ShiftRequest.create({
    shiftId: omarShift.id, userId: omarShift.userId, oldDate: omarShift.date, oldStartTime: omarShift.startTime, oldEndTime: omarShift.endTime,
    newDate: omarShift.date, newStartTime: '14:00', newEndTime: '22:00', reason: 'My son has a school event in the morning',
  });

  const task = async (title, description, priority, hours, names, statuses) => {
    const t = await Task.create({ title, description, priority, dueAt: new Date(Math.ceil((now.getTime() + hours * 36e5) / 18e5) * 18e5), createdById: people['Hina Qureshi'].id });
    await TaskAssignment.bulkCreate(names.map((n, i) => ({ taskId: t.id, userId: people[n].id, status: statuses[i], completedAt: statuses[i] === 'done' ? now : null })));
  };
  await task('Deep clean the coffee station', 'Descale the machine, wash the drip trays and wipe the shelf behind it.', 'normal', 5, ['Imran Shah', 'Usman Tariq'], ['in_progress', 'todo']);
  await task('Count the bar stock', 'Write the numbers in the stock book. Flag anything below two bottles.', 'high', 3, ['Usman Tariq'], ['todo']);
  await task('Confirm tonight’s bookings', 'Call every table of six or more.', 'high', 2, ['Ayesha Noor', 'Sana Malik'], ['done', 'in_progress']);
  await task('Label the cold store', 'Date labels on every container.', 'low', 26, ['Omar Farooq'], ['done']);

  const count = await Task.findOne({ where: { title: 'Count the bar stock' } });
  await TaskItem.bulkCreate(['Spirits', 'Soft drinks', 'Glasses', 'Napkins'].map((title, sortOrder) => ({
    taskId: count.id, title, sortOrder, doneAt: sortOrder < 1 ? now : null, doneById: sortOrder < 1 ? people['Usman Tariq'].id : null,
  })));

  const by = { createdById: people['Hina Qureshi'].id };
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  for (const [job, [startTime, endTime, area]] of Object.entries(TIMES).filter(([key]) => key !== 'default')) {
    await StaffNeed.create({ positionId: positions[job], weekdays: everyDay, startTime, endTime, area, count: 1, ...by });
  }
  await Routine.create({ title: 'Open the kitchen', positionId: positions.Chef, weekdays: everyDay, items: ['Check the fridge temperature', 'Turn on the ovens', 'Check today’s deliveries'], ...by });
  await Routine.create({ title: 'Clean the dining hall', positionId: positions.Cleaner, weekdays: [1, 3, 5], items: ['Sweep', 'Mop', 'Wipe the tables'], ...by });

  const news = await Announcement.create({ title: 'New winter menu from Friday', body: 'Please come to the tasting on Thursday at 4 PM in the main kitchen. The new menu cards are at the front desk.', ...by });
  for (const name of ['Sana Malik', 'Omar Farooq', 'Zara Khan']) await AnnouncementRead.create({ announcementId: news.id, userId: people[name].id });

  const chat = async (name, names, lines) => {
    const ids = names.map((n) => people[n].id);
    const c = await Chat.create({ name, pairKey: name ? null : [...ids].sort((a, b) => a - b).join('-'), lastMessageAt: now, ...by });
    let last;
    for (const [who, body] of lines) last = await Message.create({ chatId: c.id, userId: people[who].id, body });
    for (const userId of ids) await ChatMember.create({ chatId: c.id, userId, lastReadId: userId === last.userId ? last.id : 0 });
  };
  await chat('Bar and kitchen', ['Hina Qureshi', 'Usman Tariq', 'Omar Farooq'], [['Hina Qureshi', 'We have a table of 14 tonight at 8.'], ['Omar Farooq', 'Noted. I will prepare the starters early.'], ['Usman Tariq', 'Do they want the bar open late?']]);
  await chat(null, ['Hina Qureshi', 'Ayesha Noor'], [['Ayesha Noor', 'Can I start 30 minutes later tomorrow?'], ['Hina Qureshi', 'Yes, that is fine.']]);

  const [bar, kitchen, cleaning] = await StockCategory.bulkCreate(['Bar', 'Kitchen', 'Cleaning'].map((name) => ({ name })));
  const need = (category, item, note, name) => StockRequest.create({ item, note, openItem: item, categoryId: category.id, userId: people[name].id });
  await need(bar, 'Tonic water', 'Two boxes', 'Usman Tariq');
  await need(bar, 'Lemons', null, 'Zara Khan');
  await need(kitchen, 'Olive oil', 'The 5 litre can', 'Omar Farooq');
  await need(cleaning, 'Glass cleaner', null, 'Imran Shah');
  const month = day.slice(0, 7);
  const pay = (name, type, amount, endsOn) => PayRate.create({ userId: people[name].id, type, amount, startsOn: addDays(`${month}-01`, -31), endsOn });
  await pay('Hina Qureshi', 'monthly', 160000);
  await pay('Sana Malik', 'monthly', 120000);
  await pay('Usman Tariq', 'daily', 650);
  await pay('Imran Shah', 'daily', 550);
  await pay('Omar Farooq', 'contract', 540000, addDays(`${month}-01`, 90));
  await PayAdjustment.create({ userId: people['Sana Malik'].id, month, kind: 'bonus', amount: 10000, reason: 'Great work at the wedding', ...by });

  console.log(`Demo data added. Password for every demo account: ${DEMO_PASSWORD}`);
  for (const [name, phone, role, job] of PEOPLE) console.log(`  ${phone}  ${name} (${job || role})`);
}

demo().catch((err) => { console.error(`Demo data not added. ${err.message}`); process.exitCode = 1; }).finally(() => sequelize.close());
