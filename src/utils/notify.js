const { Notification } = require('../models');
const { push } = require('./push');

/** Saves an in-app notification for each person, and alerts their phones once the change is really saved. */
module.exports = async function notify(userIds, { type, title, body }, transaction) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  await Notification.bulkCreate(ids.map((userId) => ({ userId, type, title, body })), { transaction });
  const alert = () => { push(ids, { type, title, body }); };
  if (transaction) transaction.afterCommit(alert);
  else alert();
};
