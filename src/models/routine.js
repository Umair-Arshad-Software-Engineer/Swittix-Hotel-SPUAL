const { DataTypes } = require('sequelize');

// A task that repeats: on each chosen weekday it goes to whoever has a shift, or only to one job role
module.exports = (sequelize) => sequelize.define('Routine', {
  title: { type: DataTypes.STRING(150), allowNull: false },
  description: { type: DataTypes.TEXT },
  priority: { type: DataTypes.ENUM('low', 'normal', 'high'), allowNull: false, defaultValue: 'normal' },
  weekdays: numberList(DataTypes, 'weekdays', '0 = Sunday ... 6 = Saturday'),
  items: {
    type: DataTypes.TEXT,
    get() { return JSON.parse(this.getDataValue('items') || '[]'); },
    set(items) { this.setDataValue('items', JSON.stringify(items || [])); },
  },
  isPaused: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { tableName: 'routines' });

/** Numbers saved as text such as "5,6" and used as a list such as [5, 6] */
function numberList(types, field, comment) {
  return {
    type: types.STRING(20),
    allowNull: false,
    comment,
    get() { return (this.getDataValue(field) || '').split(',').filter(Boolean).map(Number); },
    set(list) { this.setDataValue(field, [...new Set(list || [])].sort().join(',')); },
  };
}
module.exports.numberList = numberList;
