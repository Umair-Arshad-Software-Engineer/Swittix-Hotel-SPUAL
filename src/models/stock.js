const { DataTypes } = require('sequelize');

module.exports = (sequelize) => ({
  // Kinds of stock such as Bar, Kitchen or Cleaning, made by the super admin
  StockCategory: sequelize.define('StockCategory', {
    name: { type: DataTypes.STRING(60), allowNull: false, unique: 'stock_category_name' },
  }, { tableName: 'stock_categories' }),

  // Something that is running out. Everyone sees it, so nobody asks for it twice.
  StockRequest: sequelize.define('StockRequest', {
    item: { type: DataTypes.STRING(100), allowNull: false },
    note: { type: DataTypes.STRING(255) },
    // The item's name while it is still needed, and empty once bought. Being unique, it allows one open request for each item.
    openItem: { type: DataTypes.STRING(100), unique: 'stock_open_item' },
    boughtAt: { type: DataTypes.DATE },
  }, { tableName: 'stock_requests', indexes: [{ fields: ['bought_at'] }] }),
});
