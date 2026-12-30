// Creates the database, the tables, the usual job roles and the one super admin.
// Safe to run again: it never deletes or replaces anything.
const mysql = require('mysql2/promise');
const { DataTypes } = require('sequelize');
const bcrypt = require('bcryptjs');
const env = require('../config/env');
const { sequelize, User, Position } = require('../models');
const v = require('../validators');

const POSITIONS = ['Receptionist', 'Bartender', 'Cleaner', 'Waiter', 'Chef', 'Kitchen helper', 'Cashier', 'Security guard'];

/** Adds the columns that newer versions need to tables that already exist. Never removes or changes data. */
async function addMissingColumns() {
  const queries = sequelize.getQueryInterface();
  const existing = (await queries.showAllTables()).map((t) => t.tableName || t);
  for (const model of Object.values(sequelize.models)) {
    if (!existing.includes(model.getTableName())) continue;
    const columns = await queries.describeTable(model.getTableName());
    for (const attribute of Object.values(model.getAttributes())) {
      if (columns[attribute.field] || attribute.field === 'weekly_offs') continue;
      await queries.addColumn(model.getTableName(), attribute.field, attribute);
    }
    // Kinds of notification used to be a fixed list
    if (model.name === 'Notification' && columns.type.type.startsWith('ENUM')) {
      await queries.changeColumn('notifications', 'type', { type: DataTypes.STRING(20), allowNull: false });
    }
  }
}

/** Databases made before people could have several days off have one weekly_off column. Copies it across once. */
async function upgradeWeeklyOffs() {
  const queries = sequelize.getQueryInterface();
  const columns = await queries.describeTable('users');
  if (columns.weekly_offs) return;
  await queries.addColumn('users', 'weekly_offs', User.getAttributes().weeklyOffs);
  if (columns.weekly_off) await sequelize.query('UPDATE users SET weekly_offs = weekly_off WHERE weekly_off IS NOT NULL');
}

async function setup() {
  const connection = await mysql.createConnection({ host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password, ...env.db.options });
  await connection.query(`CREATE DATABASE IF NOT EXISTS ${connection.escapeId(env.db.name)} CHARACTER SET utf8mb4`);
  await connection.end();
  await addMissingColumns();
  await sequelize.sync();
  await upgradeWeeklyOffs();

  if (!(await Position.count())) await Position.bulkCreate(POSITIONS.map((name) => ({ name })));

  if (await User.findOne({ where: { role: 'super_admin' } })) return console.log('Tables are ready. The super admin already exists.');
  const { SUPER_ADMIN_NAME, SUPER_ADMIN_PHONE, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD } = process.env;
  const result = v.createUser.safeParse({
    name: SUPER_ADMIN_NAME, phone: SUPER_ADMIN_PHONE, email: SUPER_ADMIN_EMAIL, password: SUPER_ADMIN_PASSWORD, role: 'manager',
  });
  if (!result.success) {
    const { path, message } = result.error.issues[0];
    throw new Error(`SUPER_ADMIN_${String(path[0]).toUpperCase()} in backend/.env: ${message}`);
  }
  const { name, phone, email, password } = result.data;
  await User.create({ name, phone, email, role: 'super_admin', passwordHash: await bcrypt.hash(password, 10), mustChangePassword: false });
  return console.log(`Tables are ready. Super admin created: sign in with ${phone}.`);
}

module.exports = setup;
if (require.main === module) {
  setup().catch((err) => { console.error(`Setup failed. ${err.message}`); process.exitCode = 1; }).finally(() => sequelize.close());
}
