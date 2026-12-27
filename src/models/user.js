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
  joinDate: { type: DataTypes.DATEONLY },
  weeklyOff: { type: DataTypes.TINYINT, comment: '0 = Sunday ... 6 = Saturday' },
  annualLeaveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 14 },
  casualLeaveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 10 },
  sickLeaveDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 8 },
  shortLeavesPerMonth: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 2 },
}, {
  tableName: 'users',
  defaultScope: { attributes: { exclude: ['passwordHash', 'tokenVersion'] } },
  scopes: { withSecrets: {} },
});
