// Runs against a separate database (brigade_test), which is emptied each time.
process.env.DB_NAME = 'brigade_test';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-1234';
Object.assign(process.env, { SUPER_ADMIN_NAME: 'The Owner', SUPER_ADMIN_PHONE: '0311-1111111', SUPER_ADMIN_EMAIL: 'owner@test.com', SUPER_ADMIN_PASSWORD: 'OwnerPass1', LATE_GRACE_MINUTES: '10' });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const setup = require('../src/scripts/setup');
const { sequelize, User, Attendance, Shift, Leave } = require('../src/models');
const { today, addDays, toUtc, toLocal, weekday } = require('../src/utils/time');

let server; let base;
const call = async (method, path, token, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const login = (login_, password) => call('POST', '/auth/login', null, { login: login_, password });

const tokens = {}; const ids = {}; let positionId; let n = 0;
async function add(by, key, role) {
  n += 1;
  const phone = `03${String(n).padStart(9, '0')}`;
  const r = await call('POST', '/users', tokens[by], { name: `Person ${key}`, phone, role, positionId, password: 'Temporary1' });
  if (r.status !== 201) return r;
  ids[key] = r.user.id;
  const first = await login(phone, 'Temporary1');
  assert.equal((await call('GET', '/dashboard', first.token)).status, 403, 'temporary password must be replaced first');
  const changed = await call('POST', '/auth/change-password', first.token, { currentPassword: 'Temporary1', newPassword: 'MyOwnPass1' });
  assert.equal(changed.status, 200);
  assert.equal((await call('GET', '/auth/me', first.token)).status, 401, 'old token stops working');
  tokens[key] = changed.token;
  return r;
}
const year = Number(today().slice(0, 4)) + 1; // next year, so nothing crosses a year end
const D = (md) => `${year}-${md}`;

before(async () => {
  await setup();
  await sequelize.query('SET FOREIGN_KEY_CHECKS=0');
  await sequelize.drop();
  await sequelize.query('SET FOREIGN_KEY_CHECKS=1');
  await setup(); await setup();
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const r = await login('0311 1111111', 'OwnerPass1');
  tokens.owner = r.token;
  positionId = (await call('GET', '/positions', r.token)).positions[0].id;
});
after(async () => { server.close(); await sequelize.close(); });

test('there is one super admin, and secrets never leave the server', async () => {
  assert.equal(await User.count({ where: { role: 'super_admin' } }), 1);
  const r = await login('owner@test.com', 'OwnerPass1');
  assert.equal(r.status, 200);
  assert.equal(JSON.stringify(r).includes('passwordHash'), false);
  assert.equal((await login('owner@test.com', 'nope')).status, 401);
  assert.equal((await call('POST', '/users', tokens.owner, { name: 'Second', phone: '03999999999', role: 'super_admin', password: 'Temporary1' })).status, 400);
});

test('who can add whom', async () => {
  assert.equal((await add('owner', 'm1', 'manager')).status, 201);
  assert.equal((await add('owner', 'm2', 'manager')).status, 201);
  assert.equal((await add('m1', 'x', 'manager')).status, 403);
  assert.equal((await add('m1', 'sub', 'sub_manager')).status, 201);
  assert.equal((await add('m1', 'w1', 'worker')).status, 201);
  assert.equal((await add('m2', 'w2', 'worker')).status, 201);
  assert.equal((await add('sub', 'x', 'worker')).status, 403);
  assert.equal((await add('w1', 'x', 'worker')).status, 403);
  assert.equal((await call('POST', '/users', null, {})).status, 401);
  assert.equal((await call('POST', '/users', tokens.m1, { name: 'Dup', phone: '03-000000001', role: 'worker', positionId, password: 'Temporary1' })).status, 409);
  assert.equal((await call('POST', '/users', tokens.m1, { name: 'No job', phone: '03888888888', role: 'worker', password: 'Temporary1' })).status, 400);
});

test('nobody can edit or see an equal or higher role', async () => {
  assert.equal((await call('PATCH', `/users/${ids.m2}`, tokens.m1, { name: 'Hacked' })).status, 403);
  assert.equal((await call('PATCH', `/users/${ids.w1}`, tokens.m1, { role: 'manager' })).status, 403);
  assert.equal((await call('GET', '/users', tokens.w1)).status, 403);
  const list = (await call('GET', '/users', tokens.sub)).users;
  assert.deepEqual([...new Set(list.map((u) => u.role))], ['worker']);
  const r = await call('PATCH', `/users/${ids.w1}`, tokens.m1, { email: 'w1@test.com' });
  assert.equal(r.user.email, 'w1@test.com');
  assert.equal((await call('PATCH', `/users/${ids.w1}`, tokens.m1, { name: 'Worker One' })).user.email, 'w1@test.com', 'fields not sent stay as they are');
});

test('job roles can be added; ones in use cannot be removed', async () => {
  const r = await call('POST', '/positions', tokens.m1, { name: 'Pastry chef' });
  assert.equal(r.status, 201);
  assert.equal((await call('POST', '/positions', tokens.m1, { name: 'pastry chef' })).status, 409);
  assert.equal((await call('POST', '/positions', tokens.w1, { name: 'DJ' })).status, 403);
  assert.equal((await call('DELETE', `/positions/${r.position.id}`, tokens.m1)).status, 200);
  assert.equal((await call('DELETE', `/positions/${positionId}`, tokens.m1)).status, 409);
});

test('one task for several people, each with their own progress', async () => {
  const r = await call('POST', '/tasks', tokens.sub, { title: 'Polish glasses', userIds: [ids.w1, ids.w2, ids.w1], priority: 'high' });
  assert.equal(r.status, 201);
  assert.equal(r.task.assignments.length, 2);
  assert.equal((await call('POST', '/tasks', tokens.sub, { title: 'Nope', userIds: [ids.m1] })).status, 403);
  assert.equal((await call('POST', '/tasks', tokens.w1, { title: 'Nope', userIds: [ids.w2] })).status, 403);
  const done = await call('PATCH', `/tasks/${r.task.id}/my-status`, tokens.w1, { status: 'done' });
  const of = (id) => done.task.assignments.find((a) => a.userId === id).status;
  assert.equal(of(ids.w1), 'done'); assert.equal(of(ids.w2), 'todo');
  assert.equal((await call('GET', '/tasks', tokens.w2)).tasks.length, 1);
  const edited = await call('PATCH', `/tasks/${r.task.id}`, tokens.m1, { userIds: [ids.w1] });
  assert.equal(edited.task.priority, 'high'); assert.equal(edited.task.assignments[0].status, 'done');
  assert.equal((await call('GET', '/tasks', tokens.w2)).tasks.length, 0);
  assert.equal((await call('DELETE', `/tasks/${r.task.id}`, tokens.w1)).status, 403);
  assert.ok((await call('GET', '/notifications', tokens.sub)).notifications.some((x) => x.title.includes('finished')));
  assert.equal((await call('DELETE', `/tasks/${r.task.id}`, tokens.m1)).status, 200);
});

test('pressing twice makes one task', async () => {
  const body = { title: 'Fold napkins', userIds: [ids.w1, ids.w2], dueAt: `${year}-01-05T10:00:00.000Z` };
  const [a, b] = [await call('POST', '/tasks', tokens.m1, body), await call('POST', '/tasks', tokens.m1, { ...body, userIds: [ids.w2, ids.w1] })];
  assert.equal(a.status, 201); assert.equal(b.task.id, a.task.id);
  const other = await call('POST', '/tasks', tokens.m1, { ...body, userIds: [ids.w1] });
  assert.notEqual(other.task.id, a.task.id, 'different people means a new task');
});

test('annual leave: weekly day off is free, balance holds, approval removes shifts', async () => {
  const start = D('03-01');
  await call('PATCH', `/users/${ids.w1}`, tokens.m1, { weeklyOffs: [weekday(start)], annualLeaveDays: 7 });
  assert.equal((await call('POST', '/shifts', tokens.sub, { userIds: [ids.w1], dates: [D('03-02'), D('03-20')], startTime: '18:00', endTime: '02:00' })).status, 201);
  const r = await call('POST', '/leaves', tokens.w1, { type: 'annual', startDate: start, endDate: D('03-07'), reason: 'Travel home' });
  assert.equal(r.status, 201); assert.equal(r.leave.days, 6);
  assert.equal((await call('POST', '/leaves', tokens.w1, { type: 'annual', startDate: D('03-05'), reason: 'Overlap' })).status, 409);
  const over = await call('POST', '/leaves', tokens.w1, { type: 'annual', startDate: D('04-05'), endDate: D('04-10'), reason: 'Too many' });
  assert.equal(over.status, 400); assert.match(over.message, /1 left/);
  assert.equal((await call('PATCH', `/leaves/${r.leave.id}/review`, tokens.w2, { status: 'approved' })).status, 403);
  const ok = await call('PATCH', `/leaves/${r.leave.id}/review`, tokens.sub, { status: 'approved' });
  assert.equal(ok.status, 200); assert.equal(ok.removedShifts, 1);
  assert.equal((await call('PATCH', `/leaves/${r.leave.id}/review`, tokens.m1, { status: 'rejected' })).status, 409);
  assert.equal((await call('POST', '/shifts', tokens.m1, { userIds: [ids.w1], dates: [D('03-03')], startTime: '09:00', endTime: '17:00' })).status, 409);
  assert.equal((await call('POST', '/leaves', tokens.w1, { type: 'annual', startDate: `${year}-12-30`, endDate: `${year + 1}-01-02`, reason: 'New year' })).status, 400);
  assert.equal((await call('POST', '/leaves', tokens.w1, { type: 'annual', startDate: addDays(today(), -1), reason: 'Past' })).status, 400);
  assert.equal((await call('PATCH', `/leaves/${r.leave.id}/cancel`, tokens.w1)).status, 200);
});

test('two requests at the same moment cannot both use the last days', async () => {
  await call('PATCH', `/users/${ids.w2}`, tokens.m1, { casualLeaveDays: 1 });
  const rs = await Promise.all(['05-03', '05-04', '05-05'].map((d) => call('POST', '/leaves', tokens.w2, { type: 'casual', startDate: D(d), reason: 'Race' })));
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
});

test('short leave: hours, monthly limit and overlap', async () => {
  const ask = (date, startTime, endTime) => call('POST', '/leaves', tokens.w1, { type: 'short', startDate: date, startTime, endTime, reason: 'Bank visit' });
  assert.equal((await ask(D('06-02'), '10:00', '14:00')).status, 400);
  assert.equal((await ask(D('06-02'), '14:00', '12:00')).status, 400);
  assert.equal((await ask(D('06-02'), '10:00', '12:00')).status, 201);
  assert.equal((await ask(D('06-02'), '11:00', '13:00')).status, 409);
  assert.equal((await ask(D('06-02'), '12:00', '13:00')).status, 201);
  assert.equal((await ask(D('06-09'), '10:00', '11:00')).status, 400);
  assert.equal((await ask(D('07-01'), '10:00', '11:00')).status, 201);
});

test('leave goes to someone above, never to yourself or a peer', async () => {
  const own = await call('POST', '/leaves', tokens.m1, { type: 'sick', startDate: today(), reason: 'Fever' });
  assert.equal(own.status, 201);
  for (const who of ['m1', 'm2', 'sub']) assert.equal((await call('PATCH', `/leaves/${own.leave.id}/review`, tokens[who], { status: 'approved' })).status, 403);
  assert.equal((await call('PATCH', `/leaves/${own.leave.id}/review`, tokens.owner, { status: 'approved' })).status, 200);
  assert.equal((await call('POST', '/leaves', tokens.owner, { type: 'annual', startDate: D('01-05'), reason: 'Rest' })).status, 403);
});

test('clocking in and out, late minutes, and a correction past midnight', async () => {
  assert.equal((await call('POST', '/attendance/clock-out', tokens.w2)).status, 409);
  const started = toLocal(new Date(Date.now() - 45 * 60000));
  await Shift.create({ userId: ids.w2, date: started.date, startTime: started.time, endTime: toLocal(new Date(Date.now() + 5 * 36e5)).time });
  const r = await call('POST', '/attendance/clock-in', tokens.w2);
  assert.equal(r.status, 201);
  assert.ok(r.attendance.lateMinutes >= 44 && r.attendance.lateMinutes <= 47, `late ${r.attendance.lateMinutes}`);
  assert.equal(r.attendance.date, started.date);
  assert.equal((await call('POST', '/attendance/clock-in', tokens.w2)).status, 409);
  const board = await call('GET', '/dashboard', tokens.m1);
  assert.equal(board.team.working, 1);
  assert.equal((await call('POST', '/attendance/clock-out', tokens.w2)).status, 200);
  assert.equal((await call('POST', '/attendance/clock-in', tokens.owner)).status, 403);

  const date = addDays(today(), -3);
  await Shift.create({ userId: ids.w1, date, startTime: '18:00', endTime: '02:00' });
  const entry = await Attendance.create({ userId: ids.w1, date, clockIn: toUtc(date, '18:00') });
  assert.equal((await call('POST', '/attendance/clock-in', tokens.w1)).status, 201);
  assert.equal((await entry.reload()).needsReview, true, 'a forgotten clock-out is flagged');
  assert.equal((await call('PATCH', `/attendance/${entry.id}`, tokens.w1, { clockIn: '18:00', clockOut: '02:00' })).status, 403);
  const fixed = await call('PATCH', `/attendance/${entry.id}`, tokens.sub, { clockIn: '18:30', clockOut: '02:00' });
  assert.equal(fixed.attendance.workedMinutes, 450); assert.equal(fixed.attendance.lateMinutes, 30);
  const missed = { userId: ids.w1, date: addDays(today(), -4), clockIn: '09:00', clockOut: '17:30' };
  assert.equal((await call('POST', '/attendance', tokens.w2, missed)).status, 403);
  assert.equal((await call('POST', '/attendance', tokens.sub, { ...missed, userId: ids.m1 })).status, 403);
  assert.equal((await call('POST', '/attendance', tokens.sub, { ...missed, date: addDays(today(), 2) })).status, 400);
  assert.equal((await call('POST', '/attendance', tokens.sub, missed)).attendance.workedMinutes, 510);
  assert.equal((await call('POST', '/attendance', tokens.sub, missed)).status, 409);
  const s = await call('GET', `/attendance/team-summary?from=${addDays(today(), -5)}&to=${addDays(today(), -2)}`, tokens.m1);
  const row = s.summary.find((x) => x.user.id === ids.w1);
  assert.equal(row.workedMinutes, 960); assert.equal(row.plannedMinutes, 480); assert.equal(row.lateDays, 1);
});

test('someone can have several weekly days off', async () => {
  const start = D('10-04');
  const offs = [weekday(start), weekday(addDays(start, 3))];
  const saved = await call('PATCH', `/users/${ids.w2}`, tokens.m1, { weeklyOffs: [...offs, offs[0]] });
  assert.deepEqual([...saved.user.weeklyOffs].sort(), [...offs].sort());
  assert.deepEqual((await call('PATCH', `/users/${ids.w2}`, tokens.m1, { name: 'Worker Two' })).user.weeklyOffs.length, 2, 'other edits keep them');
  assert.equal((await call('PATCH', `/users/${ids.w2}`, tokens.m1, { weeklyOffs: [0, 1, 2, 3, 4, 5, 6] })).status, 400);
  const week = await call('POST', '/leaves', tokens.w2, { type: 'annual', startDate: start, endDate: addDays(start, 6), reason: 'A full week' });
  assert.equal(week.leave.days, 5);
  await call('PATCH', `/leaves/${week.leave.id}/cancel`, tokens.w2);
  for (const d of [start, addDays(start, 3)]) assert.equal((await call('POST', '/leaves', tokens.w2, { type: 'casual', startDate: d, reason: 'Day off already' })).status, 400);
  assert.deepEqual((await call('PATCH', `/users/${ids.w2}`, tokens.m1, { weeklyOffs: [] })).user.weeklyOffs, []);
});

test('asking to change a shift', async () => {
  const mk = async (key, date) => (await Shift.create({ userId: ids[key], date, startTime: '09:00', endTime: '17:00' })).id;
  const [a, b, c] = [await mk('w1', D('09-01')), await mk('w1', D('09-02')), await mk('w1', D('09-05'))];
  const ask = (who, shiftId, date, startTime = '12:00', endTime = '20:00') => call('POST', '/shift-requests', tokens[who], { shiftId, date, startTime, endTime, reason: 'Exam in the morning' });
  assert.equal((await ask('w2', a, D('09-01'))).status, 404, 'not your shift');
  assert.equal((await ask('w1', a, D('09-01'), '09:00', '17:00')).status, 400, 'nothing changed');
  assert.equal((await ask('w1', a, D('09-02'))).status, 409, 'another shift that day');
  assert.equal((await ask('w1', a, addDays(today(), -1))).status, 400, 'in the past');
  assert.equal((await ask('w1', a, D('09-01'), '20:00', '16:00')).status, 400, 'too long');
  const both = await Promise.all([ask('w1', a, D('09-03')), ask('w1', a, D('09-03'))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], 'a double tap makes one request');
  const id = both.find((r) => r.status === 201).request.id;
  assert.equal((await call('GET', '/dashboard', tokens.sub)).team.pendingShiftRequests, 1);
  assert.equal((await call('PATCH', `/shift-requests/${id}/review`, tokens.w1, { status: 'approved' })).status, 403);
  assert.equal((await call('GET', '/shift-requests?scope=team', tokens.w2)).status, 403);
  assert.equal((await call('PATCH', `/shift-requests/${id}/review`, tokens.sub, { status: 'approved' })).status, 200);
  const moved = await Shift.findByPk(a);
  assert.deepEqual([moved.date, moved.startTime, moved.endTime], [D('09-03'), '12:00', '20:00']);
  assert.equal((await call('PATCH', `/shift-requests/${id}/review`, tokens.m1, { status: 'rejected' })).status, 409);

  const no = await ask('w1', b, D('09-02'));
  assert.equal((await call('PATCH', `/shift-requests/${no.request.id}/review`, tokens.m1, { status: 'rejected', note: 'Busy night' })).status, 200);
  assert.equal((await Shift.findByPk(b)).startTime, '09:00', 'a rejected request changes nothing');

  const third = await ask('w1', c, D('09-06'));
  assert.equal((await call('PATCH', `/shift-requests/${third.request.id}/cancel`, tokens.w2)).status, 409);
  assert.equal((await call('PATCH', `/shift-requests/${third.request.id}/cancel`, tokens.w1)).status, 200);
  await ask('w1', c, D('09-06'));
  assert.equal((await call('DELETE', `/shifts/${c}`, tokens.m1)).status, 200, 'removing the shift removes its request');
  assert.equal((await call('GET', '/dashboard', tokens.sub)).team.pendingShiftRequests, 0);
  const own = await Shift.create({ userId: ids.m1, date: D('09-01'), startTime: '09:00', endTime: '17:00' });
  const mine = await ask('m1', own.id, D('09-01'));
  assert.equal((await call('PATCH', `/shift-requests/${mine.request.id}/review`, tokens.m1, { status: 'approved' })).status, 403);
  assert.equal((await call('PATCH', `/shift-requests/${mine.request.id}/review`, tokens.owner, { status: 'approved' })).status, 200);
});

test('signing in has no end date', async () => {
  const me = await call('GET', '/auth/me', tokens.w2);
  const payload = JSON.parse(Buffer.from(me.token.split('.')[1], 'base64url'));
  assert.equal(payload.exp, undefined);
  assert.equal((await call('GET', '/dashboard', me.token)).status, 200);
});

test('people only see other people’s records when they manage them', async () => {
  const range = `from=${addDays(today(), -5)}&to=${today()}`;
  assert.equal((await call('GET', `/attendance?${range}&userId=${ids.w2}`, tokens.w1)).status, 403);
  assert.equal((await call('GET', `/shifts?${range}&userId=${ids.m1}`, tokens.sub)).status, 403);
  assert.equal((await call('GET', '/leaves?scope=team', tokens.w1)).status, 403);
  assert.equal((await call('GET', `/leaves/balance?userId=${ids.w1}`, tokens.w2)).status, 403);
  assert.equal((await call('GET', '/tasks?scope=team', tokens.w1)).status, 403);
  const team = await call('GET', '/leaves?scope=team', tokens.sub);
  assert.ok(team.leaves.every((l) => l.user.role === 'worker'));
});

test('a deactivated account stops at once, and a reset signs the person out', async () => {
  assert.equal((await call('POST', `/users/${ids.w1}/reset-password`, tokens.m1, { password: 'BrandNew99' })).status, 200);
  assert.equal((await call('GET', '/dashboard', tokens.w1)).status, 401);
  await call('PATCH', `/users/${ids.w2}`, tokens.m1, { isActive: false });
  assert.equal((await call('GET', '/dashboard', tokens.w2)).status, 401);
  assert.equal((await call('POST', '/tasks', tokens.m1, { title: 'Ghost', userIds: [ids.w2] })).status, 403);
});

test('bad input is refused with a clear message', async () => {
  assert.equal((await call('GET', '/users/abc', tokens.m1)).status, 404);
  assert.equal((await call('GET', '/shifts', tokens.m1)).status, 400);
  assert.equal((await call('POST', '/shifts', tokens.m1, { userIds: [ids.w1], dates: [`${year}-02-30`], startTime: '09:00', endTime: '17:00' })).status, 400);
  assert.equal((await call('PATCH', `/users/${ids.w1}`, tokens.m1, { positionId: 9999 })).status, 400);
  assert.equal((await call('GET', '/nothing', tokens.m1)).status, 404);
  assert.equal(await Leave.count({ where: { userId: 0 } }), 0);
});

test('guessing a password is slowed down', async () => {
  let last;
  for (let i = 0; i < 12; i += 1) last = await login('03777777777', `guess${i}`);
  assert.equal(last.status, 429);
});
