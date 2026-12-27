const { DataTypes } = require('sequelize');

// One person's duty on one date. An end time at or before the start runs past midnight.
module.exports = (sequelize) => sequelize.define('Shift', {
  date: { type: DataTypes.DATEONLY, allowNull: false },
  startTime: { type: DataTypes.STRING(5), allowNull: false },
  endTime: { type: DataTypes.STRING(5), allowNull: false },
  area: { type: DataTypes.STRING(80), comment: 'Where they work, e.g. Bar, Front desk' },
  note: { type: DataTypes.STRING(255) },
}, {
  tableName: 'shifts',
  indexes: [{ name: 'shift_user_date', unique: true, fields: ['user_id', 'date'] }, { fields: ['date'] }],
});
