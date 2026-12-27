const { User, Position } = require('../models');
const { outranks, rolesBelow } = require('../config/roles');
const HttpError = require('./httpError');

/** Name, role and job of a person, for showing next to a shift, task or request */
const brief = (as, required = false) => ({
  model: User, as, required, attributes: ['id', 'name', 'role'],
  include: [{ model: Position, as: 'position', attributes: ['id', 'name'] }],
});

/** One person below `leader`, or an error */
async function findManaged(leader, userId, options = {}) {
  const user = await User.findByPk(userId, options);
  if (!user) throw new HttpError(404, 'This person was not found.');
  if (!outranks(leader, user)) throw new HttpError(403, 'You can only manage people below your own role.');
  return user;
}

/** Active people below `leader`; fails if any id is not one of them */
async function findManagedMany(leader, userIds) {
  const users = await User.findAll({ where: { id: userIds, role: rolesBelow(leader.role), isActive: true } });
  if (users.length !== userIds.length) {
    throw new HttpError(403, 'Someone on the list is inactive or not below your role. Refresh and choose again.');
  }
  return users;
}

module.exports = { brief, findManaged, findManagedMany };
