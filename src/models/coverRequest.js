const { DataTypes } = require('sequelize');

// Someone can't work a shift and asks for another person to take it
module.exports = (sequelize) => sequelize.define('CoverRequest', {
  reason: { type: DataTypes.STRING(500), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'covered', 'rejected', 'cancelled'), allowNull: false, defaultValue: 'pending' },
}, { tableName: 'cover_requests', indexes: [{ fields: ['status'] }] });
