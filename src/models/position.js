const { DataTypes } = require('sequelize');

// Job roles such as Receptionist, Bartender or Cleaner
module.exports = (sequelize) => sequelize.define('Position', {
  name: { type: DataTypes.STRING(60), allowNull: false, unique: 'position_name' },
}, { tableName: 'positions' });
