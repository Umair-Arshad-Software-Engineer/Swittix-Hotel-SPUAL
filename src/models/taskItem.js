const { DataTypes } = require('sequelize');

// One line of a task's checklist. Everyone on the task shares the same ticks.
module.exports = (sequelize) => sequelize.define('TaskItem', {
  title: { type: DataTypes.STRING(150), allowNull: false },
  sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  doneAt: { type: DataTypes.DATE },
}, { tableName: 'task_items' });
