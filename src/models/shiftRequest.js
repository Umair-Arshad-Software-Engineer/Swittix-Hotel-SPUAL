const { DataTypes } = require('sequelize');

// Someone asks for a different day or time for one of their shifts
module.exports = (sequelize) => sequelize.define('ShiftRequest', {
  // The shift as it was when they asked
  oldDate: { type: DataTypes.DATEONLY, allowNull: false },
  oldStartTime: { type: DataTypes.STRING(5), allowNull: false },
  oldEndTime: { type: DataTypes.STRING(5), allowNull: false },
  // What they would like instead
  newDate: { type: DataTypes.DATEONLY, allowNull: false },
  newStartTime: { type: DataTypes.STRING(5), allowNull: false },
  newEndTime: { type: DataTypes.STRING(5), allowNull: false },
  reason: { type: DataTypes.STRING(500), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'approved', 'rejected', 'cancelled'), allowNull: false, defaultValue: 'pending' },
  reviewNote: { type: DataTypes.STRING(255) },
  reviewedAt: { type: DataTypes.DATE },
}, { tableName: 'shift_requests', indexes: [{ fields: ['status'] }] });
