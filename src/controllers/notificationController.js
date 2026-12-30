const { Notification } = require('../models');
const { translate } = require('../i18n');

exports.list = async (req, res) => {
  const notifications = await Notification.findAll({ where: { userId: req.user.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 100 });
  res.json({
    notifications: notifications.map((n) => ({ ...n.toJSON(), title: translate(n.title, req.language), body: translate(n.body, req.language) })),
  });
};

exports.markAllRead = async (req, res) => {
  await Notification.update({ readAt: new Date() }, { where: { userId: req.user.id, readAt: null } });
  res.json({ message: 'All read.' });
};
