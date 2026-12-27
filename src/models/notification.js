const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('Notification', {
  type: { type: DataTypes.ENUM('leave', 'task', 'shift', 'attendance'), allowNull: false },
  title: { type: DataTypes.STRING(150), allowNull: false },
  body: { type: DataTypes.STRING(300) },
  readAt: { type: DataTypes.DATE },
}, { tableName: 'notifications', indexes: [{ fields: ['user_id', 'read_at'] }] });
