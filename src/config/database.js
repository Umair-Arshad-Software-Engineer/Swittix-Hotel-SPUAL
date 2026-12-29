const { Sequelize } = require('sequelize');
const env = require('./env');

module.exports = new Sequelize(env.db.name, env.db.user, env.db.password, {
  host: env.db.host,
  port: env.db.port,
  dialect: 'mysql',
  dialectOptions: env.db.options,
  logging: false,
  timezone: '+00:00', // timestamps are stored in UTC
  define: { underscored: true, charset: 'utf8mb4' },
  pool: { max: 10, min: 2, idle: 10000 }, // two connections stay ready
});
