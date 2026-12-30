// Schedule building, cover, checklists, timesheets, announcements and chat.
// Runs against a separate database (brigade_test2), which is emptied each time.
process.env.DB_NAME = 'brigade_test2';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-1234';
Object.assign(process.env, { SUPER_ADMIN_NAME: 'The Owner', SUPER_ADMIN_PHONE: '03111111111', SUPER_ADMIN_EMAIL: 'owner@test.com', SUPER_ADMIN_PASSWORD: 'OwnerPass1' });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const setup = require('../src/scripts/setup');
const { makeRoutineTasks, sendReminders } = require('../src/jobs');
const { sequelize, User, Shift, Attendance, Leave, Position, Notification } = require('../src/models');
const { today, addDays, weekday, toLocal, shiftWindow } = require('../src/utils/time');

let server; let base; const T = {}; const id = {}; const job = {};
const call = async (method, path, who, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${T[who]}` }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const monday = addDays(today(), 7 + ((8 - weekday(today())) % 7 || 7) - 0); // a Monday at least a week away
const sunday = addDays(monday, 6);
const notes = (key) => Notification.findAll({ where: { userId: id[key] }, order: [['id', 'DESC']] });

before(async () => {
  await setup();
  await sequelize.query('SET FOREIGN_KEY_CHECKS=0'); await sequelize.drop(); await sequelize.query('SET FOREIGN_KEY_CHECKS=1');
  await setup();
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  for (const p of await Position.findAll()) job[p.name] = p.id;
  const passwordHash = await bcrypt.hash('Password1', 4);
  const people = [['boss', 'manager'], ['sub', 'sub_manager'], ['bar1', 'worker', 'Bartender'], ['bar2', 'worker', 'Bartender'], ['bar3', 'worker', 'Bartender'], ['clean', 'worker', 'Cleaner']];
  for (const [i, [key, role, position]] of people.entries()) {
    const u = await User.create({ name: `Person ${key}`, phone: `0300000000${i}`, role, positionId: job[position] || null, passwordHash, mustChangePassword: false });
    id[key] = u.id;
  }
  const login = async (phone, password) => (await call('POST', '/auth/login', null, { login: phone, password })).token;
  T.owner = await login('03111111111', 'OwnerPass1');
  for (const [i, [key]] of people.entries()) T[key] = await login(`0300000000${i}`, 'Password1');
});
after(async () => { server.close(); await sequelize.close(); });

test('drafts stay hidden until they are published', async () => {
  const shift = { userIds: [id.bar1], dates: [monday], startTime: '10:00', endTime: '18:00', draft: true };
  const seen = (await notes('bar1')).length;
  assert.equal((await call('POST', '/shifts', 'boss', shift)).status, 201);
  const range = `from=${monday}&to=${sunday}`;
  assert.equal((await call('GET', `/shifts?${range}`, 'bar1')).shifts.length, 0, 'the worker cannot see a draft');
  assert.equal((await call('GET', `/shifts/team?${range}`, 'boss')).shifts[0].published, false);
  assert.equal((await notes('bar1')).length, seen, 'and is not told about it');
  const draftId = (await call('GET', `/shifts/team?${range}`, 'boss')).shifts[0].id;
  assert.equal((await call('POST', `/shifts/${draftId}/cover`, 'bar1', { reason: 'I am away' })).status, 404);
  assert.equal((await call('POST', '/shifts/publish', 'bar1', { from: monday, to: sunday })).status, 403);
  assert.equal((await call('POST', '/shifts/publish', 'boss', { from: monday, to: sunday })).published, 1);
  assert.equal((await call('GET', `/shifts?${range}`, 'bar1')).shifts.length, 1);
  assert.equal((await notes('bar1'))[0].title, 'New shift');
  assert.equal((await call('POST', '/shifts/publish', 'boss', { from: monday, to: sunday })).published, 0);
});

test('copying a week makes drafts and skips people who are away', async () => {
  const next = addDays(monday, 7);
  await call('POST', '/shifts', 'boss', { userIds: [id.clean], dates: [monday, addDays(monday, 1)], startTime: '08:00', endTime: '16:00' });
  await Leave.create({ userId: id.clean, type: 'annual', startDate: next, endDate: next, days: 1, reason: 'Trip', status: 'approved' });
  const r = await call('POST', '/shifts/copy-week', 'boss', { from: monday, to: next });
  assert.deepEqual([r.status, r.created, r.skipped], [201, 2, 1]);
  assert.deepEqual([(await call('POST', '/shifts/copy-week', 'boss', { from: monday, to: next })).created], [0], 'a second press copies nothing');
  const drafts = (await call('GET', `/shifts/team?from=${next}&to=${addDays(next, 6)}`, 'boss')).shifts;
  assert.ok(drafts.every((s) => !s.published));
  assert.equal((await call('DELETE', `/shifts/drafts?from=${next}&to=${addDays(next, 6)}`, 'boss')).removed, 2);
});

test('autofill respects jobs, days off, leave, one shift a day, rest and weekly hours, and shares fairly', async () => {
  const from = addDays(monday, 14); const to = addDays(from, 6);
  assert.equal((await call('POST', '/shifts/autofill', 'boss', { from, to })).status, 400, 'needs come first');
  const every = [0, 1, 2, 3, 4, 5, 6];
  assert.equal((await call('POST', '/shifts/needs', 'bar1', { positionId: job.Bartender, weekdays: every, startTime: '17:00', endTime: '01:00' })).status, 403);
  const a = await call('POST', '/shifts/needs', 'boss', { positionId: job.Bartender, weekdays: every, startTime: '17:00', endTime: '01:00', area: 'Bar', count: 2 });
  const b = await call('POST', '/shifts/needs', 'boss', { positionId: job.Bartender, weekdays: every, startTime: '08:00', endTime: '14:00', count: 1 });
  assert.equal(a.need.position.name, 'Bartender');
  await User.update({ weeklyOffs: [1] }, { where: { id: id.bar1 } });
  await Leave.create({ userId: id.bar2, type: 'annual', startDate: addDays(from, 2), endDate: addDays(from, 3), days: 2, reason: 'Trip', status: 'approved' });

  const r = await call('POST', '/shifts/autofill', 'boss', { from, to });
  assert.equal(r.status, 201);
  const made = (await call('GET', `/shifts/team?from=${from}&to=${to}`, 'boss')).shifts;
  assert.equal(made.length, r.created);
  assert.equal(r.created + r.missing.reduce((s, m) => s + m.count, 0), 21, 'every place is either filled or reported');
  const bars = [id.bar1, id.bar2, id.bar3];
  assert.ok(made.every((s) => bars.includes(s.userId) && !s.published));
  assert.ok(!made.some((s) => s.userId === id.bar1 && weekday(s.date) === 1), 'day off kept');
  assert.ok(!made.some((s) => s.userId === id.bar2 && [addDays(from, 2), addDays(from, 3)].includes(s.date)), 'leave kept');
  for (const u of bars) {
    const mine = made.filter((s) => s.userId === u).map(shiftWindow).sort((x, y) => x.start - y.start);
    assert.ok(mine.reduce((s, w) => s + (w.end - w.start), 0) <= 48 * 36e5, 'at most 48 hours');
    for (let i = 1; i < mine.length; i += 1) assert.ok(mine[i].start - mine[i - 1].end >= 8 * 36e5, 'at least 8 hours of rest');
  }
  const again = await call('POST', '/shifts/autofill', 'boss', { from, to });
  assert.equal(again.created, 0, 'running it twice adds nothing');
  assert.equal(again.missing.reduce((s, m) => s + m.count, 0), r.missing.reduce((s, m) => s + m.count, 0));
  assert.equal((await call('PUT', `/shifts/needs/${b.need.id}`, 'boss', { positionId: job.Cleaner, weekdays: [2], startTime: '08:00', endTime: '14:00', count: 1 })).need.position.name, 'Cleaner');
  assert.equal((await call('DELETE', `/shifts/needs/${b.need.id}`, 'boss')).status, 200);
  assert.equal((await call('POST', '/shifts/autofill', 'boss', { from: addDays(today(), -14), to: addDays(today(), -8) })).status, 400);
});

test('someone asks for cover, the manager sees who is free and hands the shift over', async () => {
  const date = addDays(monday, 2);
  await call('POST', '/shifts', 'boss', { userIds: [id.bar1], dates: [date], startTime: '10:00', endTime: '18:00' });
  const shift = await Shift.findOne({ where: { userId: id.bar1, date } });
  assert.equal((await call('POST', `/shifts/${shift.id}/cover`, 'bar2', { reason: 'Not mine' })).status, 404);
  assert.equal((await call('POST', `/shifts/${shift.id}/cover`, 'bar1', { reason: 'Exam that day' })).status, 201);
  assert.equal((await call('POST', `/shifts/${shift.id}/cover`, 'bar1', { reason: 'Exam that day' })).status, 409);
  assert.equal((await call('GET', '/shifts/cover-requests', 'sub')).requests.length, 1);
  assert.equal((await call('GET', '/dashboard', 'boss')).team.coverRequests, 1);
  assert.equal((await call('GET', `/shifts?from=${date}&to=${date}`, 'bar1')).shifts[0].coverRequests.length, 1);

  const free = (await call('GET', `/shifts/${shift.id}/candidates`, 'boss')).candidates.map((c) => c.user.id).sort();
  assert.deepEqual(free, [id.bar2, id.bar3].sort(), 'same job only, not the person asking');
  assert.equal((await call('GET', `/shifts/${shift.id}/candidates`, 'bar2')).status, 403);
  await call('POST', '/shifts', 'boss', { userIds: [id.bar3], dates: [date], startTime: '10:00', endTime: '18:00' });
  assert.equal((await call('POST', `/shifts/${shift.id}/assign`, 'boss', { userId: id.bar3 })).status, 409, 'already working that day');
  const r = await call('POST', `/shifts/${shift.id}/assign`, 'boss', { userId: id.bar2 });
  assert.deepEqual([r.status, r.shift.user.id], [200, id.bar2]);
  assert.equal((await call('GET', '/shifts/cover-requests', 'boss')).requests.length, 0);
  assert.match((await notes('bar1'))[0].title, /takes your shift/);
  assert.equal((await notes('bar2'))[0].title, 'New shift');

  assert.equal((await call('POST', `/shifts/${shift.id}/cover`, 'bar2', { reason: 'Feeling ill' })).status, 201);
  assert.equal((await call('DELETE', `/shifts/${shift.id}/cover`, 'bar2')).status, 200);
  await call('POST', `/shifts/${shift.id}/cover`, 'bar2', { reason: 'Feeling ill' });
  assert.equal((await call('POST', `/shifts/${shift.id}/cover/reject`, 'boss')).status, 200);
  assert.equal((await notes('bar2'))[0].title, 'No cover for your shift');
});

test('checklists are shared, and keep their ticks when edited', async () => {
  const { task } = await call('POST', '/tasks', 'boss', { title: 'Open the bar', userIds: [id.bar1, id.bar2], items: ['Lights', 'Ice', 'Glasses'] });
  assert.deepEqual(task.items.map((i) => i.title), ['Lights', 'Ice', 'Glasses']);
  const tick = (who, item, done = true) => call('PATCH', `/tasks/${task.id}/items/${item}`, who, { done });
  assert.ok((await tick('bar1', task.items[1].id)).task.items[1].doneAt);
  assert.equal((await tick('clean', task.items[0].id)).status, 404);
  assert.equal((await tick('bar1', 999999)).status, 404);
  const edited = (await call('PATCH', `/tasks/${task.id}`, 'boss', { items: ['Ice', 'Music'] })).task;
  assert.deepEqual(edited.items.map((i) => [i.title, Boolean(i.doneAt)]), [['Ice', true], ['Music', false]]);
  assert.equal((await call('PATCH', `/tasks/${task.id}`, 'boss', { title: 'Open up' })).task.items.length, 2, 'editing the title leaves the checklist alone');
});

test('a repeating task goes once to everyone with that job on shift today', async () => {
  const at = { date: today(), startTime: '00:00', endTime: '12:00' };
  await Shift.create({ ...at, userId: id.clean });
  await Shift.create({ ...at, userId: id.bar1 });
  await Shift.create({ ...at, userId: id.bar3, published: false });
  const body = { title: 'Mop the hall', positionId: job.Cleaner, weekdays: [weekday(today())], items: ['Hall', 'Stairs'] };
  assert.equal((await call('POST', '/routines', 'clean', body)).status, 403);
  const { routine } = await call('POST', '/routines', 'boss', body);
  await Promise.all([makeRoutineTasks(), makeRoutineTasks()]);
  const mine = (await call('GET', '/tasks', 'clean')).tasks.filter((t) => t.title === 'Mop the hall');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].items.length, 2);
  assert.equal((await call('GET', '/tasks', 'bar1')).tasks.filter((t) => t.title === 'Mop the hall').length, 0);
  await call('POST', '/routines', 'boss', { title: 'Wash hands', weekdays: [weekday(today())] });
  assert.equal((await call('GET', '/tasks', 'bar1')).tasks.filter((t) => t.title === 'Wash hands').length, 1);
  assert.equal((await call('GET', '/tasks', 'bar3')).tasks.filter((t) => t.title === 'Wash hands').length, 0, 'a draft shift does not count');
  await call('POST', '/routines', 'boss', { title: 'Paused one', weekdays: [weekday(today())], isPaused: true });
  assert.equal((await call('GET', '/tasks', 'bar1')).tasks.filter((t) => t.title === 'Paused one').length, 0);
  assert.equal((await call('DELETE', `/routines/${routine.id}`, 'boss')).status, 200);
  assert.equal((await call('GET', '/tasks', 'clean')).tasks.filter((t) => t.title === 'Mop the hall').length, 1, 'tasks it made stay');
});

test('a reminder goes out once, shortly before the shift', async () => {
  const start = new Date(Date.now() + 30 * 60000); const end = new Date(Date.now() + 90 * 60000);
  const s = toLocal(start);
  const shift = await Shift.create({ userId: id.sub, date: s.date, startTime: s.time, endTime: toLocal(end).time });
  await sendReminders(); await sendReminders();
  const sent = (await notes('sub')).filter((n) => n.title.startsWith('Your shift starts at'));
  assert.equal(sent.length, 1);
  await shift.destroy();
});

test('breaks come off the hours; timesheets are approved and exported', async () => {
  await User.update({ clockWithoutShift: false }, { where: { id: id.sub } });
  assert.equal((await call('POST', '/attendance/clock-in', 'sub')).status, 403);
  await User.update({ clockWithoutShift: true }, { where: { id: id.sub } });
  assert.equal((await call('POST', '/attendance/clock-in', 'sub')).status, 201);
  await Attendance.update({ clockIn: new Date(Date.now() - 120 * 60000) }, { where: { userId: id.sub } });
  assert.ok((await call('POST', '/attendance/break', 'sub')).attendance.breakStartedAt);
  await Attendance.update({ breakStartedAt: new Date(Date.now() - 30 * 60000) }, { where: { userId: id.sub } });
  const out = (await call('POST', '/attendance/clock-out', 'sub')).attendance;
  assert.deepEqual([out.breakMinutes, out.workedMinutes, out.approvedAt ?? null], [30, 90, null], 'clocking out ends the break');

  const range = `from=${addDays(today(), -2)}&to=${today()}`;
  assert.equal((await call('GET', `/attendance/timesheets?${range}`, 'sub')).entries.some((e) => e.userId === id.sub), false, 'not your own');
  assert.equal((await call('GET', `/attendance/timesheets?${range}`, 'bar1')).status, 403);
  const entry = (await call('GET', `/attendance/timesheets?${range}`, 'boss')).entries.find((e) => e.userId === id.sub);
  assert.equal((await call('POST', '/attendance/approve', 'sub', { ids: [entry.id] })).approved, 0, 'nobody approves their own hours');
  assert.equal((await call('POST', '/attendance/approve', 'boss', { ids: [entry.id] })).approved, 1);

  await User.update({ name: '=HYPERLINK("x")' }, { where: { id: id.sub } });
  const { csv, rows } = await call('GET', `/attendance/export?${range}`, 'boss');
  assert.equal(rows, 1);
  assert.match(csv.split('\n')[1], /^"'=HYPERLINK\(""x""\)",sub manager,.*,30,1\.50,0,Yes,/);
  await User.update({ name: 'Person sub' }, { where: { id: id.sub } });

  const wrong = await call('PATCH', `/attendance/${entry.id}`, 'boss', { clockIn: '00:00', clockOut: '00:01', breakMinutes: 60 });
  assert.equal(wrong.status, 400);
});

test('clocking in and out on time is approved by itself', async () => {
  const start = new Date(Date.now() - 120 * 60000);
  const s = toLocal(start);
  const { bar2 } = id;
  await Shift.destroy({ where: { userId: bar2, date: s.date } });
  await Shift.create({ userId: bar2, date: s.date, startTime: s.time, endTime: toLocal().time });
  await Attendance.create({ userId: bar2, date: s.date, clockIn: start });
  assert.ok((await call('POST', '/attendance/clock-out', 'bar2')).attendance.approvedAt);
});

test('announcements show who has read them', async () => {
  assert.equal((await call('POST', '/announcements', 'bar1', { title: 'Hello', body: 'Hi' })).status, 403);
  const { announcement } = await call('POST', '/announcements', 'boss', { title: 'New menu', body: 'Taste it at 4 PM.' });
  assert.equal((await call('GET', '/dashboard', 'bar1')).news.title, 'New menu');
  assert.equal((await call('GET', '/dashboard', 'boss')).news, null, 'not your own');
  await call('POST', `/announcements/${announcement.id}/read`, 'bar1'); await call('POST', `/announcements/${announcement.id}/read`, 'bar1');
  assert.equal((await call('GET', '/dashboard', 'bar1')).news, null);
  const [seen] = (await call('GET', '/announcements', 'boss')).announcements;
  assert.deepEqual([seen.readCount, seen.audience], [1, 6]);
  assert.equal((await call('GET', '/announcements', 'bar1')).announcements[0].readCount, undefined);
  const { readers } = await call('GET', `/announcements/${announcement.id}/readers`, 'boss');
  assert.equal(readers.filter((r) => r.readAt).length, 1);
  assert.equal((await call('DELETE', `/announcements/${announcement.id}`, 'sub')).status, 403);
  assert.equal((await call('DELETE', `/announcements/${announcement.id}`, 'owner')).status, 200);
});

test('chat is private to its members and counts what is unread', async () => {
  const one = await call('POST', '/chats', 'bar1', { userIds: [id.boss] });
  const same = await call('POST', '/chats', 'boss', { userIds: [id.bar1] });
  assert.equal(one.chat.id, same.chat.id, 'one chat for two people');
  assert.equal((await call('GET', '/chats', 'boss')).chats.length, 0, 'empty chats stay hidden');
  const send = (who, body, chat = one.chat.id) => call('POST', `/chats/${chat}/messages`, who, { body });
  await send('bar1', 'Can I leave early?'); await send('bar1', 'At 5?');
  assert.equal((await call('GET', '/dashboard', 'boss')).unreadMessages, 2);
  const list = (await call('GET', '/chats', 'boss')).chats[0];
  assert.deepEqual([list.unread, list.lastMessage.body], [2, 'At 5?']);
  const { messages } = await call('GET', `/chats/${one.chat.id}/messages`, 'boss');
  assert.deepEqual(messages.map((m) => m.body), ['Can I leave early?', 'At 5?']);
  assert.equal((await call('GET', '/dashboard', 'boss')).unreadMessages, 0);
  await send('boss', 'Yes');
  assert.deepEqual((await call('GET', `/chats/${one.chat.id}/messages?after=${messages[1].id}`, 'bar1')).messages.map((m) => m.body), ['Yes']);
  assert.equal((await call('GET', `/chats/${one.chat.id}/messages`, 'bar2')).status, 404, 'others cannot read it');
  assert.equal((await send('bar2', 'Hi')).status, 404);
  assert.equal((await call('GET', `/chats/${one.chat.id}/messages`, 'owner')).status, 404, 'not even the owner');

  assert.equal((await call('POST', '/chats', 'bar1', { userIds: [id.bar2, id.bar3], name: 'Bar' })).status, 403);
  const { chat } = await call('POST', '/chats', 'boss', { userIds: [id.bar1, id.bar2], name: 'Bar team' });
  assert.equal(chat.members.length, 3);
  assert.equal((await call('PUT', `/chats/${chat.id}`, 'bar1', { userIds: [id.bar1], name: 'Mine' })).status, 403);
  assert.equal((await call('PUT', `/chats/${chat.id}`, 'boss', { userIds: [id.bar1, id.bar3], name: 'Bar' })).chat.members.length, 3);
  assert.equal((await send('bar2', 'Still here?', chat.id)).status, 404, 'removed people are out');
  assert.equal((await call('DELETE', `/chats/${chat.id}/me`, 'bar3')).status, 200);
  assert.equal((await call('GET', '/chats', 'bar1')).chats.some((c) => c.id === chat.id), true);
});
