const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('Leave', {
  type: { type: DataTypes.ENUM('annual', 'casual', 'sick', 'unpaid', 'short'), allowNull: false },
  startDate: { type: DataTypes.DATEONLY, allowNull: false },
  endDate: { type: DataTypes.DATEONLY, allowNull: false },
  // Only for short leave
  startTime: { type: DataTypes.STRING(5) },
  endTime: { type: DataTypes.STRING(5) },
  // Working days used (weekly off days are not counted); 0 for short leave
  days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  reason: { type: DataTypes.STRING(500), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'approved', 'rejected', 'cancelled'), allowNull: false, defaultValue: 'pending' },
  reviewNote: { type: DataTypes.STRING(255) },
  reviewedAt: { type: DataTypes.DATE },
}, {
  tableName: 'leaves',
  indexes: [{ fields: ['user_id', 'start_date'] }, { fields: ['status'] }],
});
