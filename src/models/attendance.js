const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('Attendance', {
  date: { type: DataTypes.DATEONLY, allowNull: false },
  clockIn: { type: DataTypes.DATE, allowNull: false },
  clockOut: { type: DataTypes.DATE },
  workedMinutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  lateMinutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  // True when someone forgot to clock out; a manager then enters the right time
  needsReview: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  note: { type: DataTypes.STRING(255) },
  // Unpaid break time, already taken off workedMinutes
  breakMinutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  breakStartedAt: { type: DataTypes.DATE },
  approvedAt: { type: DataTypes.DATE },
}, {
  tableName: 'attendance',
  indexes: [{ name: 'attendance_user_date', unique: true, fields: ['user_id', 'date'] }, { fields: ['date'] }],
});
