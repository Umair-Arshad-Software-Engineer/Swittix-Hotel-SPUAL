// Sends alerts that arrive even when the app is closed: to web browsers (see webPush.js), and to the
// Android app through Firebase Cloud Messaging. The Android part is off until FIREBASE_KEY_FILE in .env points to the service account key from the Firebase console.
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { Device, WebDevice, User } = require('../models');
const { firebaseKeyFile } = require('../config/env');
const { translate } = require('../i18n');
const { sendToBrowser } = require('./webPush');

const key = readKey();
// Only tests use a different address
const SEND_URL = process.env.FCM_TEST_URL || `https://fcm.googleapis.com/v1/projects/${key?.project_id}/messages:send`;

function readKey() {
  if (!firebaseKeyFile) return null;
  try {
    const found = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../..', firebaseKeyFile), 'utf8'));
    if (!found.project_id || !found.private_key || !found.client_email) throw new Error('it is not a service account key');
    return found;
  } catch (err) {
    console.error(`Phone alerts are off. FIREBASE_KEY_FILE could not be used: ${err.message}`);
    return null;
  }
}

let access = null;
/** A short-lived pass for Firebase, asked for again a few minutes before it ends */
async function accessToken() {
  if (access && access.until > Date.now()) return access.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: key.token_uri, iat: now, exp: now + 3600 },
    key.private_key, { algorithm: 'RS256' },
  );
  const answer = await fetch(key.token_uri, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const data = await answer.json();
  if (!answer.ok) throw new Error(`Firebase refused the key: ${data.error_description || data.error}`);
  access = { token: data.access_token, until: Date.now() + (data.expires_in - 300) * 1000 };
  return access.token;
}

async function sendOne(device, { type, title, body }) {
  const answer = await fetch(SEND_URL, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}` },
    body: JSON.stringify({
      message: {
        token: device.token,
        notification: { title, body: body || undefined },
        data: { type },
        android: { priority: 'HIGH', notification: { channel_id: 'spaul_alerts', icon: 'ic_notification', color: '#8A5A00', sound: 'default' } },
      },
    }),
  });
  if (answer.ok) return;
  const { error } = await answer.json().catch(() => ({}));
  const code = error?.details?.find((d) => d.errorCode)?.errorCode;
  // The app was removed from that phone, or the token was replaced
  if (code === 'UNREGISTERED' || answer.status === 404) await device.destroy();
  else console.error(`Phone alert not sent: ${answer.status} ${error?.message || ''}`);
}

/** Sends to many at once, but not to all of them in one go. One that fails does not stop the others. */
async function sendAll(devices, send) {
  for (let i = 0; i < devices.length; i += 20) {
    await Promise.all(devices.slice(i, i + 20).map((d) => send(d).catch((err) => console.error(`Alert not sent: ${err.message}`))));
  }
}

/** Alerts the phones and browsers of these people, each in their own language. Never fails the work that caused it. */
async function push(userIds, { type, title, body }) {
  if (!userIds.length) return;
  try {
    const mine = { where: { userId: userIds }, include: [{ model: User, as: 'user', required: true, where: { isActive: true }, attributes: ['id', 'language'] }] };
    const [phones, browsers] = await Promise.all([key ? Device.findAll(mine) : [], WebDevice.findAll(mine)]);
    const inTheirLanguage = ({ user }) => ({ type, title: translate(title, user.language), body: translate(body, user.language) });
    await Promise.all([
      sendAll(browsers, (d) => sendToBrowser(d, inTheirLanguage(d))),
      phones.length && accessToken() // once, before sending side by side
        .then(() => sendAll(phones, (d) => sendOne(d, inTheirLanguage(d)))),
    ]);
  } catch (err) {
    console.error(`Alerts not sent: ${err.message}`);
  }
}

module.exports = { push, isPushOn: Boolean(key) };
