// Browser notifications (against a pretend push service) and the web app. Uses its own database, brigade_test4.
const http = require('node:http');
const { createECDH, randomBytes } = require('node:crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ece = require('http_ece');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'brigade_test4';
process.env.FIREBASE_KEY_FILE = '';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-1234';
Object.assign(process.env, { SUPER_ADMIN_NAME: 'The Owner', SUPER_ADMIN_PHONE: '03111111111', SUPER_ADMIN_EMAIL: 'owner@test.com', SUPER_ADMIN_PASSWORD: 'OwnerPass1' });

const got = []; let status = 201;
const service = http.createServer((req, res) => {
  const parts = [];
  req.on('data', (d) => parts.push(d)).on('end', () => { got.push({ url: req.url, headers: req.headers, body: Buffer.concat(parts) }); res.statusCode = status; res.end(); });
});

let server; let base; let m; let address; const T = {}; const id = {}; const browser = {};
const call = async (method, url, who, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${T[who]}` }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const settle = () => new Promise((done) => { setTimeout(done, 250); });
/** What a real browser makes when someone allows notifications */
function makeBrowser(name) {
  const ecdh = createECDH('prime256v1'); const auth = randomBytes(16);
  return { ecdh, auth, subscription: { endpoint: `${address}/${name}`, keys: { p256dh: ecdh.generateKeys('base64url'), auth: auth.toString('base64url') } } };
}
const read = (b, message) => JSON.parse(ece.decrypt(message.body, { version: 'aes128gcm', privateKey: b.ecdh, authSecret: b.auth.toString('base64url') }));

before(async () => {
  await new Promise((done) => { service.listen(0, '127.0.0.1', done); });
  address = `http://127.0.0.1:${service.address().port}`; process.env.WEB_PUSH_TEST_URL = address;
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
    browser[key] = makeBrowser(key);
  }
});
after(async () => { server.close(); service.close(); service.closeAllConnections(); await m.sequelize.close(); });

test('the server keeps one pair of keys and only gives out the public one', async () => {
  const [a, b] = await Promise.all([call('GET', '/devices/web-key', 'ann'), call('GET', '/devices/web-key', 'bob')]);
  assert.equal(a.key, b.key);
  assert.equal(Buffer.from(a.key, 'base64url').length, 65);
  assert.equal(await m.Setting.count(), 1);
  assert.equal(JSON.stringify(a).includes(JSON.parse((await m.Setting.findOne()).value).privateKey), false);
  assert.equal((await call('GET', '/devices/web-key', null)).status, 401);
});

test('only real push services are accepted', async () => {
  const bad = (endpoint) => call('POST', '/devices/web', 'ann', { ...browser.ann.subscription, endpoint });
  for (const url of ['http://localhost:3306/', 'https://evil.example/fcm.googleapis.com/', 'https://googleapis.com.evil.example/x', 'http://fcm.googleapis.com/x', 'https://evil-googleapis.com/x', 'https://a@evil.example/googleapis.com/', 'file:///etc/passwd']) {
    assert.equal((await bad(url)).status, 400, url);
  }
  const { isPushAddress } = require('../src/utils/webPush');
  for (const url of ['https://fcm.googleapis.com/fcm/send/abc', 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://db5p.notify.windows.com/w/?token=abc']) assert.ok(isPushAddress(url), url);
});

test('a notification reaches the browser, sealed, signed and in the right language', async () => {
  for (const key of ['ann', 'bob']) assert.equal((await call('POST', '/devices/web', key, browser[key].subscription)).status, 200);
  await call('PATCH', '/auth/me/language', 'ann', { language: 'el' });
  await call('POST', '/tasks', 'boss', { title: 'Mop the hall', userIds: [id.ann, id.bob] });
  await settle();
  const to = (key) => got.find((g) => g.url === `/${key}`);
  assert.deepEqual(read(browser.bob, to('bob')), { type: 'task', title: 'New task', body: 'Mop the hall' });
  assert.deepEqual(read(browser.ann, to('ann')), { type: 'task', title: 'Νέα εργασία', body: 'Mop the hall' });
  assert.equal(to('bob').headers.urgency, 'high');
  const [, token, key] = to('bob').headers.authorization.match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(key, (await call('GET', '/devices/web-key', 'bob')).key);
  const claims = jwt.decode(token);
  assert.deepEqual([claims.aud, claims.sub], [address, 'mailto:owner@test.com']);
});

test('signing out, a new person on the same browser, and browsers that are gone', async () => {
  await call('POST', '/devices/web', 'bob', browser.ann.subscription);
  assert.equal(await m.WebDevice.count({ where: { userId: id.ann } }), 0, 'the browser is now Bob’s');
  await call('POST', '/devices/web/remove', 'ann', { endpoint: browser.ann.subscription.endpoint });
  assert.equal(await m.WebDevice.count({ where: { userId: id.bob } }), 2, 'nobody removes another person’s browser');
  await call('POST', '/devices/web/remove', 'bob', { endpoint: browser.ann.subscription.endpoint });
  status = 503;
  assert.equal((await call('POST', '/tasks', 'boss', { title: 'One', userIds: [id.bob] })).status, 201);
  await settle();
  assert.equal(await m.WebDevice.count({ where: { userId: id.bob } }), 1, 'kept when the service has trouble');
  status = 410;
  await call('POST', '/tasks', 'boss', { title: 'Two', userIds: [id.bob] });
  await settle();
  assert.equal(await m.WebDevice.count({ where: { userId: id.bob } }), 0);
  status = 201;
  await call('POST', '/devices/web', 'bob', browser.bob.subscription);
  await call('POST', `/users/${id.bob}/reset-password`, 'boss', { password: 'Another123' });
  assert.equal(await m.WebDevice.count(), 0, 'a password reset ends them');
});
