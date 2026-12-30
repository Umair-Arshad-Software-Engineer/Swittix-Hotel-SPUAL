// Stock requests and salaries. Runs against a separate database (brigade_test5), which is emptied each time.
process.env.DB_NAME = 'brigade_test5';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-1234';
Object.assign(process.env, { SUPER_ADMIN_NAME: 'The Owner', SUPER_ADMIN_PHONE: '03111111111', SUPER_ADMIN_EMAIL: 'owner@test.com', SUPER_ADMIN_PASSWORD: 'OwnerPass1' });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const setup = require('../src/scripts/setup');
const { translate } = require('../src/i18n');
const { workOutSalary } = require('../src/utils/salary');
const { sequelize, User, Attendance, Notification, PayPayment } = require('../src/models');
const { today, addDays } = require('../src/utils/time');

let server; let base; const T = {}; const id = {};
const call = async (method, path, who, body, language = 'en') => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'Accept-Language': language, Authorization: `Bearer ${T[who]}` }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const lastNote = (key) => Notification.findOne({ where: { userId: id[key] }, order: [['id', 'DESC']] });
const month = today().slice(0, 7);
const lastMonth = addDays(`${month}-01`, -1).slice(0, 7);
const nextMonth = addDays(`${month}-01`, 32).slice(0, 7);

before(async () => {
  await setup();
  await sequelize.query('SET FOREIGN_KEY_CHECKS=0'); await sequelize.drop(); await sequelize.query('SET FOREIGN_KEY_CHECKS=1');
  await setup();
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const passwordHash = await bcrypt.hash('Password1', 4);
  const people = [['boss', 'manager'], ['sub', 'sub_manager'], ['ann', 'worker'], ['bob', 'worker']];
  for (const [i, [key, role]] of people.entries()) {
    id[key] = (await User.create({ name: `Person ${key}`, phone: `0300000000${i}`, role, passwordHash, mustChangePassword: false })).id;
    T[key] = (await call('POST', '/auth/login', null, { login: `0300000000${i}`, password: 'Password1' })).token;
  }
  T.owner = (await call('POST', '/auth/login', null, { login: '03111111111', password: 'OwnerPass1' })).token;
});
after(async () => { server.close(); await sequelize.close(); });

// ---- Stock
test('only the super admin makes stock categories', async () => {
  for (const who of ['ann', 'sub', 'boss']) assert.equal((await call('POST', '/stock/categories', who, { name: 'Bar' })).status, 403);
  const { category } = await call('POST', '/stock/categories', 'owner', { name: 'Bar' });
  id.bar = category.id;
  id.kitchen = (await call('POST', '/stock/categories', 'owner', { name: 'Kichen' })).category.id;
  assert.equal((await call('POST', '/stock/categories', 'owner', { name: 'bar' })).message, 'That category already exists.');
  assert.equal((await call('PATCH', `/stock/categories/${id.kitchen}`, 'owner', { name: 'Kitchen' })).category.name, 'Kitchen');
  assert.deepEqual((await call('GET', '/stock', 'ann')).categories.map((c) => c.name), ['Bar', 'Kitchen']);
});

test('an item can only be on the list once, whoever asks and however it is typed', async () => {
  const made = await call('POST', '/stock', 'ann', { categoryId: id.bar, item: ' Olive   oil ', note: 'Two bottles' });
  assert.equal(made.status, 201); assert.equal(made.request.item, 'Olive oil'); assert.equal(made.request.category.name, 'Bar');
  id.oil = made.request.id;
  assert.equal((await lastNote('boss')).title, 'Person ann asked for stock');
  assert.equal(await lastNote('bob'), null, 'workers are not disturbed');
  const again = await call('POST', '/stock', 'bob', { categoryId: id.kitchen, item: 'OLIVE OIL' });
  assert.equal(again.status, 409); assert.equal(again.message, 'Olive oil is already on the list, from Person ann.');
  assert.equal((await call('POST', '/stock', 'bob', { categoryId: id.kitchen, item: 'olive oil' }, 'el')).message, 'Υπάρχει ήδη στη λίστα: Olive oil, από Person ann.');
  const both = await Promise.all(['ann', 'bob'].map((who) => call('POST', '/stock', who, { categoryId: id.bar, item: 'Ice' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], 'also when two people press at the same moment');
  const seen = await call('GET', '/stock', 'bob');
  assert.deepEqual(seen.requests.map((r) => r.item), ['Ice', 'Olive oil']);
  assert.equal(seen.requests[1].user.name, 'Person ann'); assert.equal(seen.requests[1].openItem, undefined);
  assert.equal((await call('GET', '/dashboard', 'bob')).stockNeeded, 2);
  assert.equal((await call('POST', '/stock', 'bob', { categoryId: 9999, item: 'Salt' })).status, 400);
  assert.equal((await call('POST', '/stock', 'bob', { categoryId: id.bar, item: ' ' }, 'el')).message, 'Συμπληρώστε το είδος.');
});

test('a leader marks it as bought, and then it can be asked for again', async () => {
  assert.equal((await call('POST', `/stock/${id.oil}/bought`, 'bob')).status, 403);
  assert.equal((await call('DELETE', `/stock/${id.oil}`, 'bob')).status, 403, 'nobody removes another worker’s request');
  assert.equal((await call('DELETE', `/stock/categories/${id.bar}`, 'owner')).status, 409);
  assert.equal((await call('POST', `/stock/${id.oil}/bought`, 'sub')).status, 200);
  assert.equal((await call('POST', `/stock/${id.oil}/bought`, 'sub')).status, 409);
  assert.equal((await lastNote('ann')).title, 'Your stock request was bought');
  const again = await call('POST', '/stock', 'bob', { categoryId: id.kitchen, item: 'Olive oil' });
  assert.equal(again.status, 201);
  assert.equal((await call('DELETE', `/stock/${again.request.id}`, 'bob')).status, 200);
  for (const r of (await call('GET', '/stock', 'ann')).requests.filter((x) => !x.boughtAt)) await call('DELETE', `/stock/${r.id}`, 'boss');
  assert.equal((await call('DELETE', `/stock/categories/${id.bar}`, 'owner')).status, 200);
  const old = (await call('GET', '/stock', 'ann')).requests;
  assert.equal(old.length, 1); assert.equal(old[0].category, null); assert.equal(old[0].boughtBy.name, 'Person sub');
});

// ---- The sums, for April 2026 (30 days)
const sum = (data) => workOutSalary({ month: '2026-04', rates: [], entries: [], shifts: [], leaves: [], adjustments: [], now: new Date('2026-05-10'), ...data });
const shift = (day) => ({ date: `2026-04-${day}`, startTime: '10:00', endTime: '18:00' });
const worked = (day, minutes, approved = true) => ({ date: `2026-04-${day}`, clockOut: new Date(), workedMinutes: minutes, approvedAt: approved ? new Date() : null });
const monthly = { type: 'monthly', amount: 90000, startsOn: '2026-01-01' };

test('monthly: the full salary, less a day for each missed shift without leave', () => {
  assert.equal(sum({ rates: [monthly] }).total, 90000);
  const leaves = [{ type: 'annual', status: 'approved', startDate: '2026-04-03', endDate: '2026-04-03' }, { type: 'short', status: 'approved', startDate: '2026-04-04', endDate: '2026-04-04' }];
  const r = sum({ rates: [monthly], shifts: ['01', '02', '03', '04'].map(shift), entries: [worked('01', 480)], leaves });
  assert.deepEqual(r.lines[1], { kind: 'absence', amount: -6000, days: 2, dates: ['2026-04-02', '2026-04-04'] }, 'the 3rd was approved leave');
  assert.equal(r.total, 84000);
  assert.equal(sum({ rates: [monthly], shifts: [shift('20')], now: new Date('2026-04-20T06:00:00Z') }).total, 90000, 'a shift that is not over is not missed');
  assert.equal(sum({ rates: [{ ...monthly, startsOn: '2026-04-16' }] }).total, 45000, 'someone who starts halfway gets half');
});

test('monthly: unpaid leave takes off its working days', () => {
  const leaves = [{ type: 'unpaid', status: 'approved', startDate: '2026-04-06', endDate: '2026-04-12' }];
  const r = sum({ rates: [monthly], leaves, weeklyOffs: [0, 6], shifts: [shift('07')] });
  assert.equal(r.lines[1].days, 5); assert.equal(r.total, 75000);
  const all = [{ type: 'unpaid', status: 'approved', startDate: '2026-04-01', endDate: '2026-04-30' }];
  assert.equal(sum({ rates: [{ ...monthly, amount: 100001 }], leaves: all }).total, 0, 'never below zero');
});

test('daily: the hourly rate for approved hours only', () => {
  const rates = [{ type: 'daily', amount: 550, startsOn: '2026-01-01' }];
  const r = sum({ rates, entries: [worked('01', 480), worked('02', 455), worked('03', 300, false), { date: '2026-04-05', needsReview: true, workedMinutes: 0 }], shifts: [shift('09')] });
  assert.equal(r.total, 8571); // 935 minutes at 5.50
  assert.deepEqual([r.unapproved, r.unapprovedMinutes], [2, 300]);
});

test('contract: the months together make exactly the agreed total', () => {
  const rates = [{ type: 'contract', amount: 100000, startsOn: '2026-01-15', endsOn: '2026-07-10' }];
  const totals = Array.from({ length: 8 }, (_, i) => sum({ month: `2026-0${i + 1}`, rates }).total);
  assert.equal(totals.reduce((a, b) => a + b), 100000);
  assert.equal(totals[3], 16949); // 30 of 177 days
  assert.equal(totals[7], 0);
});

test('a change inside a month counts each part for its own days, and bonuses and fines are added', () => {
  const r = sum({
    rates: [{ type: 'daily', amount: 600, startsOn: '2026-04-11' }, monthly], entries: [worked('05', 600), worked('12', 600)],
    adjustments: [{ id: 1, kind: 'bonus', amount: 5000, reason: 'Thanks' }, { id: 2, kind: 'fine', amount: 2000, reason: 'Broken glasses' }],
  });
  assert.deepEqual(r.lines.map((l) => l.amount), [30000, 6000, 5000, -2000]); assert.equal(r.total, 39000); assert.equal(r.type, 'daily');
});

// ---- Who may do what
test('only the super admin sees and changes salaries; everyone else sees their own', async () => {
  const rate = { type: 'monthly', amount: 90000, startsOn: `${lastMonth}-01` };
  for (const who of ['ann', 'sub', 'boss']) {
    for (const [method, path, body] of [['GET', `/pay?month=${month}`], ['GET', `/pay/people/${id.ann}?month=${month}`], ['POST', `/pay/people/${id.ann}/rates`, rate],
      ['POST', '/pay/adjustments', { userId: id.ann, month, kind: 'bonus', amount: 100, reason: 'Me' }], ['POST', `/pay/people/${id.ann}/paid`, { month, total: 0 }],
      ['POST', `/pay/people/${id.ann}/unpaid`, { month }], ['DELETE', '/pay/rates/1'], ['DELETE', '/pay/adjustments/1']]) {
      assert.equal((await call(method, path, who, body)).status, 403, `${who} ${method} ${path}`);
    }
  }
  assert.equal((await call('POST', `/pay/people/${id.ann}/rates`, 'owner', rate)).status, 201);
  assert.equal((await call('POST', `/pay/people/${id.ann}/rates`, 'owner', { ...rate, amount: 93000 })).status, 201);
  const seen = await call('GET', `/pay/people/${id.ann}?month=${lastMonth}`, 'owner');
  assert.equal(seen.rates.length, 1, 'the same start date replaces it'); assert.equal(seen.salary.total, 93000);
  assert.equal((await call('GET', `/pay/mine?month=${lastMonth}`, 'ann')).salary.total, 93000);
  assert.equal((await call('GET', `/pay/mine?month=${lastMonth}`, 'bob')).salary.lines.length, 0);
  const list = (await call('GET', `/pay?month=${lastMonth}`, 'owner')).people;
  assert.deepEqual(list.map((p) => [p.user.name, p.type, p.total]), [['Person ann', 'monthly', 93000], ['Person bob', null, 0], ['Person boss', null, 0], ['Person sub', null, 0]]);
  // Nothing about pay may travel with a person’s other details
  assert.doesNotMatch(JSON.stringify(await call('GET', `/users/${id.ann}`, 'boss')), /93000|pay/i);
});

test('wrong amounts and dates are refused', async () => {
  const rate = (data) => call('POST', `/pay/people/${id.bob}/rates`, 'owner', { type: 'daily', amount: 500, startsOn: `${month}-01`, ...data });
  assert.equal((await rate({ amount: 0 })).status, 400);
  assert.equal((await rate({ amount: 5.5 })).status, 400);
  assert.equal((await rate({ type: 'contract' })).message, 'Choose the last day of the contract.');
  assert.equal((await rate({ type: 'contract', endsOn: `${lastMonth}-01` })).status, 400);
  assert.equal((await call('GET', `/pay?month=${nextMonth}`, 'owner')).message, 'This month has not started yet.');
  assert.equal((await call('GET', '/pay?month=2026-13', 'owner')).status, 400);
});

test('bonus, fine and payment', async () => {
  const adjust = (data) => call('POST', '/pay/adjustments', 'owner', { userId: id.ann, month: lastMonth, kind: 'bonus', amount: 5000, reason: 'Great work', ...data });
  const bonus = await adjust(); assert.equal(bonus.status, 201);
  const note = await lastNote('ann');
  assert.match(note.body, /^€50\.00, [A-Z][a-z]{2} 20\d\d\. Great work$/);
  assert.match(translate(note.body, 'el'), /^50,00 €, \S+ 20\d\d\. Great work$/);
  assert.equal((await adjust({ reason: '' })).status, 400);
  const fine = await adjust({ kind: 'fine', amount: 1000, reason: 'Late' });
  const pay = (total) => call('POST', `/pay/people/${id.ann}/paid`, 'owner', { month: lastMonth, total });
  assert.equal((await pay(93000)).status, 409, 'only the total on the screen can be paid');
  assert.equal((await pay(97000)).status, 200);
  assert.equal((await pay(97000)).status, 409);
  assert.equal((await lastNote('ann')).title, 'Your salary was paid');
  assert.equal((await adjust()).status, 409, 'a paid month is closed');
  assert.equal((await call('DELETE', `/pay/adjustments/${fine.adjustment.id}`, 'owner')).status, 409);
  // A new rate does not rewrite a month that was paid
  await call('POST', `/pay/people/${id.ann}/rates`, 'owner', { type: 'monthly', amount: 100000, startsOn: `${lastMonth}-01` });
  const { salary } = await call('GET', `/pay/people/${id.ann}?month=${lastMonth}`, 'owner');
  assert.equal(salary.total, 97000); assert.equal(salary.totalNow, 104000); assert.ok(salary.paidAt); assert.equal(salary.lines.length, 3);
  const own = (await call('GET', `/pay/mine?month=${lastMonth}`, 'ann')).salary;
  assert.equal(own.total, 97000); assert.equal(own.totalNow, undefined);
  assert.equal((await call('POST', `/pay/people/${id.ann}/unpaid`, 'owner', { month: lastMonth })).status, 200);
  assert.equal((await call('POST', `/pay/people/${id.ann}/unpaid`, 'owner', { month: lastMonth })).status, 404);
  assert.equal((await call('DELETE', `/pay/adjustments/${fine.adjustment.id}`, 'owner')).status, 200);
  assert.equal((await call('GET', `/pay/mine?month=${lastMonth}`, 'ann')).salary.total, 105000);
  assert.equal((await call('POST', `/pay/people/${id.bob}/paid`, 'owner', { month: lastMonth, total: 0 })).message, 'Set how this person is paid first.');
  await adjust({ userId: id.bob, kind: 'fine', amount: 100, reason: 'Late' });
  assert.equal((await call('POST', `/pay/people/${id.bob}/paid`, 'owner', { month: lastMonth, total: -100 })).message, 'The fines are higher than the salary. Change them first.');
  const twice = await Promise.all([1, 2].map(() => pay(105000)));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]); assert.equal(await PayPayment.count(), 1);
});

test('hours from the clock reach the salary once approved', async () => {
  await call('POST', `/pay/people/${id.sub}/rates`, 'owner', { type: 'daily', amount: 800, startsOn: `${lastMonth}-01` });
  const date = `${lastMonth}-03`;
  await call('POST', '/attendance', 'boss', { userId: id.sub, date, clockIn: '10:00', clockOut: '18:30', breakMinutes: 30 });
  assert.equal((await call('GET', `/pay/mine?month=${lastMonth}`, 'sub')).salary.total, 6400);
  await Attendance.update({ approvedAt: null }, { where: { userId: id.sub } });
  const { salary } = await call('GET', `/pay/people/${id.sub}?month=${lastMonth}`, 'owner');
  assert.deepEqual([salary.total, salary.unapproved, salary.unapprovedMinutes], [0, 1, 480]);
});
