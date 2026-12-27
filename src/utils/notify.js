const { Notification } = require('../models');

/** Saves an in-app notification for each person. */
module.exports = async function notify(userIds, { type, title, body }, transaction) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  await Notification.bulkCreate(ids.map((userId) => ({ userId, type, title, body })), { transaction });
};
