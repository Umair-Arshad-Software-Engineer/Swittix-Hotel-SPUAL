const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { User, Position, Device, WebDevice } = require('../models');
const { jwtSecret } = require('../config/env');
const HttpError = require('../utils/httpError');

// No end date: people stay signed in until they sign out. Changing or resetting the password,
// or turning the account off, still ends every session at once (see middleware/auth.js).
const makeToken = (user) => jwt.sign({ sub: String(user.id), v: user.tokenVersion }, jwtSecret);

const publicUser = (user) => {
  const { passwordHash, tokenVersion, ...rest } = user.toJSON();
  return rest;
};

// Compared against when the account does not exist, so both cases take equally long
const DUMMY_HASH = bcrypt.hashSync('no-such-account', 10);

exports.login = async (req, res) => {
  const { login, password } = req.data;
  const where = login.includes('@') ? { email: login.toLowerCase() } : { phone: login.replace(/[\s()-]/g, '') };
  const user = await User.scope('withSecrets').findOne({ where, include: { model: Position, as: 'position' } });
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'The phone, email or password is wrong.');
  if (!user.isActive) throw new HttpError(403, 'This account is turned off. Ask your manager.');
  res.json({ token: makeToken(user), user: publicUser(user) });
};

// Also gives a fresh token, so older ones that had an end date are replaced
exports.me = (req, res) => res.json({ token: makeToken(req.user), user: publicUser(req.user) });

/** The language of this person's alerts */
exports.setLanguage = async (req, res) => {
  await User.update({ language: req.data.language }, { where: { id: req.user.id } });
  res.json({ message: 'Saved.' });
};

exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.data;
  if (!(await bcrypt.compare(currentPassword, req.user.passwordHash))) throw new HttpError(400, 'Your current password is wrong.');
  if (currentPassword === newPassword) throw new HttpError(400, 'Choose a password different from the current one.');
  await req.user.update({
    passwordHash: await bcrypt.hash(newPassword, 10),
    mustChangePassword: false,
    tokenVersion: req.user.tokenVersion + 1,
  });
  // Other phones are signed out now, so they get no more alerts. This one registers again.
  await Device.destroy({ where: { userId: req.user.id } });
  await WebDevice.destroy({ where: { userId: req.user.id } });
  res.json({ token: makeToken(req.user), user: publicUser(req.user) });
};
