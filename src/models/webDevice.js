const { DataTypes } = require('sequelize');

// A browser that gets notifications for the person signed in on it (Chrome, Edge, Firefox, and Safari on iPhone)
module.exports = (sequelize) => sequelize.define('WebDevice', {
  endpoint: { type: DataTypes.STRING(700), allowNull: false, unique: 'web_device_endpoint' },
  // The browser's own keys: only it can read what is sent
  p256dh: { type: DataTypes.STRING(120), allowNull: false },
  auth: { type: DataTypes.STRING(40), allowNull: false },
}, { tableName: 'web_devices' });
