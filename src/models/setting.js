const { DataTypes } = require('sequelize');

// Values the server makes for itself once and then keeps
module.exports = (sequelize) => sequelize.define('Setting', {
  name: { type: DataTypes.STRING(60), primaryKey: true },
  value: { type: DataTypes.TEXT, allowNull: false },
}, { tableName: 'settings' });
