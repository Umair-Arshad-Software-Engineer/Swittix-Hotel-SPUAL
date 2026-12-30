const { Device, WebDevice } = require('../models');
const { getKeys, isPushAddress } = require('../utils/webPush');
const HttpError = require('../utils/httpError');

/** This phone now belongs to the signed-in person, whoever used it before */
exports.save = async (req, res) => {
  await Device.upsert({ token: req.data.token, userId: req.user.id });
  res.json({ message: 'Saved.' });
};

exports.remove = async (req, res) => {
  await Device.destroy({ where: { token: req.data.token, userId: req.user.id } });
  res.json({ message: 'Removed.' });
};

// ---- Web browsers

/** The public key a browser needs before it can ask for notifications */
exports.webKey = async (req, res) => res.json({ key: (await getKeys()).publicKey });

exports.saveWeb = async (req, res) => {
  const { endpoint, keys } = req.data;
  if (!isPushAddress(endpoint)) throw new HttpError(400, 'This browser is not supported.');
  await WebDevice.upsert({ endpoint, p256dh: keys.p256dh, auth: keys.auth, userId: req.user.id });
  res.json({ message: 'Saved.' });
};

exports.removeWeb = async (req, res) => {
  await WebDevice.destroy({ where: { endpoint: req.data.endpoint, userId: req.user.id } });
  res.json({ message: 'Removed.' });
};
