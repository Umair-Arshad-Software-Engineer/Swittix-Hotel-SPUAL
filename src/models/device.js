const { DataTypes } = require('sequelize');

// A phone that gets alerts for the person signed in on it. The token comes from Firebase.
module.exports = (sequelize) => sequelize.define('Device', {
  token: { type: DataTypes.STRING(500), allowNull: false, unique: 'device_token' },
}, { tableName: 'devices' });
