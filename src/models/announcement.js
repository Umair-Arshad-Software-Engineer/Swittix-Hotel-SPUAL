const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('Announcement', {
  title: { type: DataTypes.STRING(150), allowNull: false },
  body: { type: DataTypes.TEXT, allowNull: false },
}, { tableName: 'announcements' });
