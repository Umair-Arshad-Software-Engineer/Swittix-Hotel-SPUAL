const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../config/env');
const { User, Position } = require('../models');
const HttpError = require('../utils/httpError');

/** Requires a valid token. The person is loaded fresh, so a deactivated account stops working at once. */
async function requireLogin(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'Sign in to continue.');

  let payload;
  try {
    payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'Your session has ended. Sign in again.');
  }

  const user = await User.scope('withSecrets').findByPk(payload.sub, { include: { model: Position, as: 'position' } });
  if (!user || !user.isActive || user.tokenVersion !== payload.v) {
    throw new HttpError(401, 'Your session has ended. Sign in again.');
  }
  req.user = user;
  next();
}

/** Blocks everything else until a temporary password has been replaced. */
function requireOwnPassword(req, res, next) {
  if (req.user.mustChangePassword) throw new HttpError(403, 'Choose your own password first.');
  next();
}

const allow = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) throw new HttpError(403, 'Your role does not allow this.');
  next();
};

const leadersOnly = allow('super_admin', 'manager', 'sub_manager');

module.exports = { requireLogin, requireOwnPassword, allow, leadersOnly };
