const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('Task', {
  title: { type: DataTypes.STRING(150), allowNull: false },
  description: { type: DataTypes.TEXT },
  priority: { type: DataTypes.ENUM('low', 'normal', 'high'), allowNull: false, defaultValue: 'normal' },
  dueAt: { type: DataTypes.DATE },
  // Set when a repeating task made this one: which, and for what date
  routineId: { type: DataTypes.INTEGER },
  routineDate: { type: DataTypes.DATEONLY },
}, { tableName: 'tasks', indexes: [{ name: 'task_routine_date', unique: true, fields: ['routine_id', 'routine_date'] }] });
