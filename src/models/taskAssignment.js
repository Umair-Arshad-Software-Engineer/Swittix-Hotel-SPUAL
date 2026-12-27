const { DataTypes } = require('sequelize');

// Links a task to each person doing it. Everyone has their own progress.
module.exports = (sequelize) => sequelize.define('TaskAssignment', {
  status: { type: DataTypes.ENUM('todo', 'in_progress', 'done'), allowNull: false, defaultValue: 'todo' },
  completedAt: { type: DataTypes.DATE },
}, {
  tableName: 'task_assignments',
  indexes: [{ name: 'assignment_task_user', unique: true, fields: ['task_id', 'user_id'] }],
});
