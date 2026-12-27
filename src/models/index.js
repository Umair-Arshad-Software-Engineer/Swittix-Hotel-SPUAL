const sequelize = require('../config/database');

const Position = require('./position')(sequelize);
const User = require('./user')(sequelize);
const Shift = require('./shift')(sequelize);
const ShiftRequest = require('./shiftRequest')(sequelize);
const Attendance = require('./attendance')(sequelize);
const Leave = require('./leave')(sequelize);
const Task = require('./task')(sequelize);
const TaskAssignment = require('./taskAssignment')(sequelize);
const Notification = require('./notification')(sequelize);

const required = { allowNull: false };

Position.hasMany(User, { foreignKey: 'positionId', onDelete: 'RESTRICT' });
User.belongsTo(Position, { as: 'position', foreignKey: 'positionId', onDelete: 'RESTRICT' });
User.belongsTo(User, { as: 'addedBy', foreignKey: 'addedById', onDelete: 'SET NULL' });

for (const [Model, name] of [[Shift, 'shifts'], [Attendance, 'attendance'], [Leave, 'leaves'], [ShiftRequest, 'shiftRequests'], [Notification, 'notifications']]) {
  User.hasMany(Model, { as: name, foreignKey: { name: 'userId', ...required }, onDelete: 'CASCADE' });
  Model.belongsTo(User, { as: 'user', foreignKey: { name: 'userId', ...required }, onDelete: 'CASCADE' });
}

Shift.belongsTo(User, { as: 'createdBy', foreignKey: 'createdById', onDelete: 'SET NULL' });
ShiftRequest.belongsTo(Shift, { as: 'shift', foreignKey: { name: 'shiftId', ...required }, onDelete: 'CASCADE' });
ShiftRequest.belongsTo(User, { as: 'reviewedBy', foreignKey: 'reviewedById', onDelete: 'SET NULL' });
Leave.belongsTo(User, { as: 'reviewedBy', foreignKey: 'reviewedById', onDelete: 'SET NULL' });

Task.belongsTo(User, { as: 'createdBy', foreignKey: 'createdById', onDelete: 'SET NULL' });
Task.hasMany(TaskAssignment, { as: 'assignments', foreignKey: { name: 'taskId', ...required }, onDelete: 'CASCADE' });
TaskAssignment.belongsTo(Task, { as: 'task', foreignKey: { name: 'taskId', ...required }, onDelete: 'CASCADE' });
TaskAssignment.belongsTo(User, { as: 'user', foreignKey: { name: 'userId', ...required }, onDelete: 'CASCADE' });

module.exports = { sequelize, Position, User, Shift, ShiftRequest, Attendance, Leave, Task, TaskAssignment, Notification };
