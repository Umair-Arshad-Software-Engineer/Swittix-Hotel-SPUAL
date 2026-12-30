const { DataTypes } = require('sequelize');
const { numberList } = require('./routine');

// How many people of a job role are needed at a time, on which weekdays. Autofill plans from these.
module.exports = (sequelize) => sequelize.define('StaffNeed', {
  weekdays: numberList(DataTypes, 'weekdays', '0 = Sunday ... 6 = Saturday'),
  startTime: { type: DataTypes.STRING(5), allowNull: false },
  endTime: { type: DataTypes.STRING(5), allowNull: false },
  area: { type: DataTypes.STRING(80) },
  count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
}, { tableName: 'staff_needs' });
