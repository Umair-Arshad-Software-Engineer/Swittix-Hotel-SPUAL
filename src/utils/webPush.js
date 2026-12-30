// Notifications for web browsers (the Web Push standard). No account anywhere is needed:
// the server makes its own keys the first time and keeps them in the database.
const webpush = require('web-push');
const { WebDevice, Setting, User } = require('../models');
const { webPushContact } = require('../config/env');

// Browsers only ever give addresses at these services. Anything else could make the server call somewhere it should not.
const SERVICES = /^https:\/\/([\w-]+\.)*(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)\//;
const isPushAddress = (url) => SERVICES.test(url) || Boolean(process.env.WEB_PUSH_TEST_URL && url.startsWith(process.env.WEB_PUSH_TEST_URL));

let keys = null;
async function getKeys() {
  if (keys) return keys;
  // If two requests come at once, both end up with the pair that was saved first
  const [saved] = await Setting.findOrCreate({ where: { name: 'web_push_keys' }, defaults: { value: JSON.stringify(webpush.generateVAPIDKeys()) } });
  keys = JSON.parse(saved.value);
  return keys;
}

let contact = null;
/** Push services want a way to reach whoever runs this server */
async function getContact() {
  if (contact) return contact;
  const email = webPushContact || (await User.findOne({ where: { role: 'super_admin' } }))?.email;
  contact = `mailto:${email || 'admin@example.com'}`;
  return contact;
}

async function sendToBrowser(device, message) {
  const { publicKey, privateKey } = await getKeys();
  const request = webpush.generateRequestDetails(
    { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
    JSON.stringify(message),
    { vapidDetails: { subject: await getContact(), publicKey, privateKey }, TTL: 24 * 3600, urgency: 'high' },
  );
  const { 'Content-Length': _, ...headers } = request.headers;
  const answer = await fetch(request.endpoint, { method: 'POST', headers, body: request.body, redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (answer.ok) return;
  // Notifications were turned off in that browser, or it was cleared
  if (answer.status === 404 || answer.status === 410) await WebDevice.destroy({ where: { id: device.id } });
  else console.error(`Browser notification not sent: ${answer.status} ${(await answer.text()).slice(0, 200)}`);
}

module.exports = { getKeys, isPushAddress, sendToBrowser };
