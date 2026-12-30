// Phone alerts (against a pretend Firebase) and Greek messages. Uses its own database, brigade_test3.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'brigade_test3';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-1234';
Object.assign(process.env, { SUPER_ADMIN_NAME: 'The Owner', SUPER_ADMIN_PHONE: '03111111111', SUPER_ADMIN_EMAIL: 'owner@test.com', SUPER_ADMIN_PASSWORD: 'OwnerPass1' });

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const sent = []; let passes = 0; let gone = null; let isBroken = false;
const firebase = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/token') {
      passes += 1;
      const claims = jwt.verify(new URLSearchParams(body).get('assertion'), publicKey, { algorithms: ['RS256'] });
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
      return res.end(JSON.stringify({ access_token: 'pass', expires_in: 3600 }));
    }
    const { message } = JSON.parse(body);
    if (isBroken) { res.statusCode = 503; return res.end('{}'); }
    if (message.token === gone) { res.statusCode = 404; return res.end(JSON.stringify({ error: { message: 'gone', details: [{ errorCode: 'UNREGISTERED' }] } })); }
    assert.equal(req.headers.authorization, 'Bearer pass');
    sent.push(message);
    return res.end('{}');
  });
});

let server; let base; let m; const T = {}; const id = {};
const call = async (method, url, who, body, language) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${T[who]}`, ...(language && { 'Accept-Language': language }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const settle = () => new Promise((done) => { setTimeout(done, 250); });
const phone = (key) => `${key}-phone-token-0123456789`;

before(async () => {
  await new Promise((done) => { firebase.listen(0, done); });
  const url = `http://127.0.0.1:${firebase.address().port}`;
  const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fb')), 'key.json');
  fs.writeFileSync(keyFile, JSON.stringify({ project_id: 'test', client_email: 'a@test', private_key: privateKey, token_uri: `${url}/token` }));
  process.env.FIREBASE_KEY_FILE = keyFile; process.env.FCM_TEST_URL = `${url}/send`;

  m = require('../src/models');
  const setup = require('../src/scripts/setup');
  await setup();
  await m.sequelize.query('SET FOREIGN_KEY_CHECKS=0'); await m.sequelize.drop(); await m.sequelize.query('SET FOREIGN_KEY_CHECKS=1');
  await setup();
  server = require('../src/app').listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const passwordHash = await require('bcryptjs').hash('Password1', 4);
  for (const [i, [key, role]] of [['boss', 'manager'], ['ann', 'worker'], ['bob', 'worker']].entries()) {
    id[key] = (await m.User.create({ name: `Person ${key}`, phone: `0300000000${i}`, role, passwordHash, mustChangePassword: false })).id;
    T[key] = (await call('POST', '/auth/login', null, { login: `0300000000${i}`, password: 'Password1' })).token;
    assert.equal((await call('POST', '/devices', key, { token: phone(key) })).status, 200);
  }
});
after(async () => { server.close(); firebase.close(); firebase.closeAllConnections(); await m.sequelize.close(); });

test('each person is alerted in their own language', async () => {
  assert.equal((await call('PATCH', '/auth/me/language', 'ann', { language: 'el' })).status, 200);
  assert.equal((await call('PATCH', '/auth/me/language', 'ann', { language: 'xx' })).status, 400);
  const date = require('../src/utils/time').addDays(require('../src/utils/time').today(), 3);
  await call('POST', '/shifts', 'boss', { userIds: [id.ann, id.bob], dates: [date], startTime: '14:00', endTime: '22:00' });
  await settle();
  const to = (key) => sent.find((s) => s.token === phone(key));
  assert.equal(to('bob').notification.title, 'New shift');
  assert.match(to('bob').notification.body, /2:00 PM to 10:00 PM$/);
  assert.equal(to('ann').notification.title, 'Νέα βάρδια');
  assert.match(to('ann').notification.body, /^\S+ \d+ \S+, 14:00 έως 22:00$/);
  assert.equal(to('ann').android.notification.channel_id, 'spaul_alerts');
  assert.equal(to('boss'), undefined);
  assert.equal(passes, 1, 'the pass is used again');
  // The same notification reads in the language of the app that asks
  assert.equal((await call('GET', '/notifications', 'ann', null, 'el')).notifications[0].title, 'Νέα βάρδια');
  assert.equal((await call('GET', '/notifications', 'ann', null, 'en')).notifications[0].title, 'New shift');
});

test('a draft sends nothing, and neither does a change that fails', async () => {
  sent.length = 0;
  const date = require('../src/utils/time').addDays(require('../src/utils/time').today(), 4);
  await call('POST', '/shifts', 'boss', { userIds: [id.bob], dates: [date], startTime: '14:00', endTime: '22:00', draft: true });
  assert.equal((await call('POST', '/shifts', 'boss', { userIds: [id.bob], dates: [date], startTime: '14:00', endTime: '22:00' })).status, 409);
  await settle();
  assert.equal(sent.length, 0);
});

test('messages alert the others in the chat, not the sender', async () => {
  sent.length = 0;
  const { chat } = await call('POST', '/chats', 'bob', { userIds: [id.ann] });
  await call('POST', `/chats/${chat.id}/messages`, 'bob', { body: 'Hello Ann' });
  await settle();
  assert.deepEqual(sent.map((s) => [s.token, s.notification.title, s.notification.body, s.data.type]), [[phone('ann'), 'Person bob', 'Hello Ann', 'chat']]);
});

test('a phone belongs to whoever signed in last, and stops after signing out', async () => {
  await call('POST', '/devices', 'bob', { token: phone('ann') });
  assert.equal(await m.Device.count({ where: { userId: id.ann } }), 0);
  assert.equal((await call('POST', '/devices/remove', 'ann', { token: phone('ann') })).status, 200);
  assert.equal(await m.Device.count({ where: { userId: id.bob } }), 2, 'nobody removes another person’s phone');
  await call('POST', '/devices/remove', 'bob', { token: phone('ann') });
  assert.equal(await m.Device.count({ where: { userId: id.bob } }), 1);
});

test('a phone without the app is forgotten, and trouble at Firebase never stops the work', async () => {
  gone = phone('bob');
  await call('POST', '/tasks', 'boss', { title: 'First', userIds: [id.bob] });
  await settle();
  assert.equal(await m.Device.count({ where: { userId: id.bob } }), 0);
  gone = null; isBroken = true;
  await call('POST', '/devices', 'bob', { token: phone('bob') });
  assert.equal((await call('POST', '/tasks', 'boss', { title: 'Second', userIds: [id.bob] })).status, 201);
  await settle();
  assert.equal(await m.Device.count({ where: { userId: id.bob } }), 1, 'kept for next time');
  isBroken = false;
  await call('POST', `/users/${id.bob}/reset-password`, 'boss', { password: 'Another123' });
  assert.equal(await m.Device.count({ where: { userId: id.bob } }), 0, 'a password reset ends its alerts');
});

test('errors come back in Greek when the app is Greek', async () => {
  assert.equal((await call('POST', '/attendance/clock-out', 'ann', null, 'el')).message, 'Δεν έχετε χτυπήσει είσοδο.');
  assert.equal((await call('POST', '/attendance/clock-out', 'ann')).message, 'You are not clocked in.');
  assert.equal((await call('POST', '/tasks', 'boss', { title: 'x', userIds: [id.ann] }, 'el-GR')).message, 'Συμπληρώστε τίτλο.');
});

test('every message in the code has a Greek translation', () => {
  const { translate } = require('../src/i18n');
  const known = Object.keys(require('../src/i18n/el'));
  const root = path.join(__dirname, '../src');
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js') && !/^(i18n|scripts|config|models|server|utils.push)/.test(f));
  const missing = [];
  for (const file of files) {
    const code = fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    const found = [
      ...code.matchAll(/HttpError\(\d+, (['"`])(.+?)\1/g), ...code.matchAll(/(?:title|body|message): (['"`])(.+?)\1(?=[ ,})])/g),
      ...code.matchAll(/(?:\? |: |\|\| )(['`])([A-Z`$][^'`]*?[a-z.][^'`]* [^'`]*?)\1(?=[ ,;})])/g),
      ...(file.includes('validators') ? code.matchAll(/, (')([a-zA-Z][^']* [^']*)'\)/g) : []),
    ].map((x) => x[2]);
    for (const text of found) {
      // Notes on hours and kinds of leave are translated by the app itself
      if (/^(Saved\.|Forgot to clock out|Added by .*|Corrected by .*|\w+ leave|\$\{showDate.*)$/.test(text) || !/[a-z]{3}/.test(text.replace(/\$\{[^}]*\}/g, ''))) continue;
      const shape = new RegExp(`^${text.split(/\$\{[^}]*\}/).map((x) => x.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')).join('.+')}$`);
      if (!known.some((k) => shape.test(k))) missing.push(`${file}: ${text}`);
    }
  }
  assert.deepEqual(missing, []);
  const say = (text) => translate(text, 'el');
  assert.equal(say('From Tue 5 Jan, 5:00 PM to 1:00 AM to Wed 6 Jan, 12:00 PM to 8:00 PM'), 'Από Τρί 5 Ιαν, 17:00 έως 01:00 σε Τετ 6 Ιαν, 12:00 έως 20:00');
  assert.equal(say('Annual leave, Mon 28 Sept to Tue 29 Sept. Enjoy'), 'Κανονική άδεια, Δευ 28 Σεπ έως Τρί 29 Σεπ. Enjoy');
  assert.equal(say('Short leave, Mon 4 Jan, 5:00 PM to 7:00 PM'), 'Ολιγόωρη άδεια, Δευ 4 Ιαν, 17:00 έως 19:00');
  assert.equal(say('This request is already cancelled.'), 'Το αίτημα είναι ήδη: ακυρωμένο.');
  assert.equal(say('Mop the floor'), 'Mop the floor');
});
