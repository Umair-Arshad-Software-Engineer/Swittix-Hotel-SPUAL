const { Notification } = require('../models');

exports.list = async (req, res) => {
  const notifications = await Notification.findAll({ where: { userId: req.user.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 100 });
  res.json({ notifications });
};

exports.markAllRead = async (req, res) => {
  await Notification.update({ readAt: new Date() }, { where: { userId: req.user.id, readAt: null } });
  res.json({ message: 'All read.' });
};
