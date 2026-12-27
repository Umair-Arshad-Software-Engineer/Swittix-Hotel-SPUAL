const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('Task', {
  title: { type: DataTypes.STRING(150), allowNull: false },
  description: { type: DataTypes.TEXT },
  priority: { type: DataTypes.ENUM('low', 'normal', 'high'), allowNull: false, defaultValue: 'normal' },
  dueAt: { type: DataTypes.DATE },
}, { tableName: 'tasks' });
