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
const TaskItem = require('./taskItem')(sequelize);
const Routine = require('./routine')(sequelize);
const StaffNeed = require('./staffNeed')(sequelize);
const CoverRequest = require('./coverRequest')(sequelize);
const Announcement = require('./announcement')(sequelize);
const AnnouncementRead = require('./announcementRead')(sequelize);
const Device = require('./device')(sequelize);
const WebDevice = require('./webDevice')(sequelize);
const Setting = require('./setting')(sequelize);
const { Chat, ChatMember, Message } = require('./chat')(sequelize);
const { StockCategory, StockRequest } = require('./stock')(sequelize);
const { PayRate, PayAdjustment, PayPayment } = require('./pay')(sequelize);

const required = { allowNull: false };

Position.hasMany(User, { foreignKey: 'positionId', onDelete: 'RESTRICT' });
User.belongsTo(Position, { as: 'position', foreignKey: 'positionId', onDelete: 'RESTRICT' });
User.belongsTo(User, { as: 'addedBy', foreignKey: 'addedById', onDelete: 'SET NULL' });

for (const [Model, name] of [[Shift, 'shifts'], [Attendance, 'attendance'], [Leave, 'leaves'], [ShiftRequest, 'shiftRequests'], [Notification, 'notifications'],
  [CoverRequest, 'coverRequests'], [AnnouncementRead, 'announcementReads'], [ChatMember, 'chatMembers'], [Message, 'messages'], [Device, 'devices'], [WebDevice, 'webDevices'],
  [PayRate, 'payRates'], [PayAdjustment, 'payAdjustments'], [PayPayment, 'payPayments']]) {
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

Task.hasMany(TaskItem, { as: 'items', foreignKey: { name: 'taskId', ...required }, onDelete: 'CASCADE' });
TaskItem.belongsTo(User, { as: 'doneBy', foreignKey: 'doneById', onDelete: 'SET NULL' });

for (const Model of [Routine, StaffNeed]) {
  Model.belongsTo(Position, { as: 'position', foreignKey: 'positionId', onDelete: 'CASCADE' });
  Model.belongsTo(User, { as: 'createdBy', foreignKey: 'createdById', onDelete: 'SET NULL' });
}

Attendance.belongsTo(User, { as: 'approvedBy', foreignKey: 'approvedById', onDelete: 'SET NULL' });
Shift.hasMany(CoverRequest, { as: 'coverRequests', foreignKey: { name: 'shiftId', ...required }, onDelete: 'CASCADE' });
CoverRequest.belongsTo(Shift, { as: 'shift', foreignKey: { name: 'shiftId', ...required }, onDelete: 'CASCADE' });
CoverRequest.belongsTo(User, { as: 'coveredBy', foreignKey: 'coveredById', onDelete: 'SET NULL' });

Announcement.belongsTo(User, { as: 'createdBy', foreignKey: 'createdById', onDelete: 'SET NULL' });
Announcement.hasMany(AnnouncementRead, { as: 'reads', foreignKey: { name: 'announcementId', ...required }, onDelete: 'CASCADE' });

Chat.belongsTo(User, { as: 'createdBy', foreignKey: 'createdById', onDelete: 'SET NULL' });
Chat.hasMany(ChatMember, { as: 'members', foreignKey: { name: 'chatId', ...required }, onDelete: 'CASCADE' });
ChatMember.belongsTo(Chat, { as: 'chat', foreignKey: { name: 'chatId', ...required }, onDelete: 'CASCADE' });
Chat.hasMany(Message, { as: 'messages', foreignKey: { name: 'chatId', ...required }, onDelete: 'CASCADE' });

StockRequest.belongsTo(StockCategory, { as: 'category', foreignKey: 'categoryId', onDelete: 'SET NULL' });
StockRequest.belongsTo(User, { as: 'user', foreignKey: 'userId', onDelete: 'SET NULL' });
StockRequest.belongsTo(User, { as: 'boughtBy', foreignKey: 'boughtById', onDelete: 'SET NULL' });
PayAdjustment.belongsTo(User, { as: 'createdBy', foreignKey: 'createdById', onDelete: 'SET NULL' });
PayPayment.belongsTo(User, { as: 'paidBy', foreignKey: 'paidById', onDelete: 'SET NULL' });

module.exports = {
  sequelize, Position, User, Shift, ShiftRequest, Attendance, Leave, Task, TaskAssignment, TaskItem, Notification,
  Routine, StaffNeed, CoverRequest, Announcement, AnnouncementRead, Chat, ChatMember, Message, Device, WebDevice, Setting,
  StockCategory, StockRequest, PayRate, PayAdjustment, PayPayment,
};
