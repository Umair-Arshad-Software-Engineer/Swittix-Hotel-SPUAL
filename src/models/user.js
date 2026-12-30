const { DataTypes } = require('sequelize');
const { ROLES } = require('../config/roles');

module.exports = (sequelize) => sequelize.define('User', {
  name: { type: DataTypes.STRING(100), allowNull: false },
  phone: { type: DataTypes.STRING(20), allowNull: false, unique: 'user_phone' },
  email: { type: DataTypes.STRING(150), unique: 'user_email' },
  passwordHash: { type: DataTypes.STRING(100), allowNull: false },
  mustChangePassword: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  // Raised whenever the password changes, which signs out every other device
  tokenVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  role: { type: DataTypes.ENUM(...ROLES), allowNull: false, defaultValue: 'worker' },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  language: { type: DataTypes.STRING(5), allowNull: false, defaultValue: 'en', comment: 'For alerts: en or el' },
  joinDate: { type: DataTypes.DATEONLY },
  // Saved as text such as "5,6" and used as a list such as [5, 6]
  weeklyOffs: {
    type: DataTypes.STRING(20),
    allowNull: false,
    defaultValue: '',
    comment: 'Days off: 0 = Sunday ... 6 = Saturday',
    get() { return (this.getDataValue('weeklyOffs') || '').split(',').filter(Boolean).map(Number); },
    set(days) { this.setDataValue('weeklyOffs', [...new Set(days || [])].sort().join(',')); },
  },
  clockWithoutShift: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, comment: 'May clock in on a day with no planned shift' },
  annualLeaveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 14 },
  casualLeaveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 10 },
  sickLeaveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 8 },
  shortLeavesPerMonth: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 2 },
}, {
  tableName: 'users',
  defaultScope: { attributes: { exclude: ['passwordHash', 'tokenVersion'] } },
  scopes: { withSecrets: {} },
});
