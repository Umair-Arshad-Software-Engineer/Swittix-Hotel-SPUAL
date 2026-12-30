const { DataTypes } = require('sequelize');

// All money is in whole cents, so sums are always exact
module.exports = (sequelize) => ({
  // How someone is paid from a date on, until their next row. Old rows stay, so earlier months keep their old rate.
  PayRate: sequelize.define('PayRate', {
    type: { type: DataTypes.ENUM('monthly', 'contract', 'daily'), allowNull: false },
    amount: { type: DataTypes.INTEGER, allowNull: false, comment: 'Cents: for a month, for the whole contract, or for an hour' },
    startsOn: { type: DataTypes.DATEONLY, allowNull: false },
    endsOn: { type: DataTypes.DATEONLY, comment: 'Last day of a contract' },
  }, { tableName: 'pay_rates', indexes: [{ name: 'pay_rate_user_start', unique: true, fields: ['user_id', 'starts_on'] }] }),

  PayAdjustment: sequelize.define('PayAdjustment', {
    month: { type: DataTypes.STRING(7), allowNull: false, comment: 'YYYY-MM' },
    kind: { type: DataTypes.ENUM('bonus', 'fine'), allowNull: false },
    amount: { type: DataTypes.INTEGER, allowNull: false, comment: 'Cents, always above zero' },
    reason: { type: DataTypes.STRING(255), allowNull: false },
  }, { tableName: 'pay_adjustments', indexes: [{ fields: ['month', 'user_id'] }] }),

  // A month that was paid, kept exactly as it was on that day
  PayPayment: sequelize.define('PayPayment', {
    month: { type: DataTypes.STRING(7), allowNull: false, comment: 'YYYY-MM' },
    total: { type: DataTypes.INTEGER, allowNull: false },
    salary: {
      type: DataTypes.TEXT, allowNull: false,
      get() { return JSON.parse(this.getDataValue('salary')); },
      set(value) { this.setDataValue('salary', JSON.stringify(value)); },
    },
  }, { tableName: 'pay_payments', indexes: [{ name: 'pay_payment_user_month', unique: true, fields: ['user_id', 'month'] }] }),
});
