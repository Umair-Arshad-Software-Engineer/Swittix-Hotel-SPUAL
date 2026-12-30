const bcrypt = require('bcryptjs');
const { User, Position, Device, WebDevice } = require('../models');
const { CAN_ADD, rolesBelow } = require('../config/roles');
const { findManaged } = require('../utils/people');
const HttpError = require('../utils/httpError');
const { today } = require('../utils/time');

const withPosition = {
  include: [
    { model: Position, as: 'position', attributes: ['id', 'name'] },
    { model: User, as: 'addedBy', attributes: ['id', 'name'] },
  ],
};

async function checkRoleAndPosition(leader, { role, positionId }) {
  if (role && !CAN_ADD[leader.role].includes(role)) throw new HttpError(403, 'You cannot give someone this role.');
  if (positionId && !(await Position.findByPk(positionId))) throw new HttpError(400, 'Choose a job role from the list.');
}

/** Everyone below the signed-in person */
exports.list = async (req, res) => {
  const users = await User.findAll({
    where: { role: rolesBelow(req.user.role) }, ...withPosition, order: [['isActive', 'DESC'], ['name', 'ASC']],
  });
  res.json({ users });
};

exports.get = async (req, res) => res.json({ user: await findManaged(req.user, req.params.id, withPosition) });

exports.create = async (req, res) => {
  const { password, ...data } = req.data;
  await checkRoleAndPosition(req.user, data);
  if (data.role === 'worker' && !data.positionId) throw new HttpError(400, 'Choose a job role for this worker.');
  const created = await User.create({
    ...data,
    joinDate: data.joinDate || today(),
    passwordHash: await bcrypt.hash(password, 10),
    mustChangePassword: true,
    addedById: req.user.id,
  });
  res.status(201).json({ user: await User.findByPk(created.id, withPosition) });
};

exports.update = async (req, res) => {
  const user = await findManaged(req.user, req.params.id);
  await checkRoleAndPosition(req.user, req.data);
  if ((req.data.role || user.role) === 'worker' && 'positionId' in req.data && !req.data.positionId) {
    throw new HttpError(400, 'Choose a job role for this worker.');
  }
  await user.update(req.data);
  res.json({ user: await User.findByPk(user.id, withPosition) });
};

/** Sets a temporary password and signs the person out everywhere */
exports.resetPassword = async (req, res) => {
  const user = await findManaged(req.user, req.params.id);
  await User.update(
    { passwordHash: await bcrypt.hash(req.data.password, 10), mustChangePassword: true },
    { where: { id: user.id } },
  );
  await User.increment('tokenVersion', { where: { id: user.id } });
  await Device.destroy({ where: { userId: user.id } });
  await WebDevice.destroy({ where: { userId: user.id } });
  res.json({ message: 'Password reset.' });
};
