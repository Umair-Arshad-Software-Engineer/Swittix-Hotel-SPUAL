const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });

// MySQL 8 logins need the server's public key. Fetching it is only safe when MySQL runs on
// this same machine, because then nobody on the network can swap the key.
const dbHost = process.env.DB_HOST || '127.0.0.1';
const isLocalDb = ['127.0.0.1', 'localhost', '::1'].includes(dbHost);

const env = {
  port: Number(process.env.PORT || 5000),
  isProduction: process.env.NODE_ENV === 'production',
  db: {
    host: dbHost,
    options: isLocalDb ? { allowPublicKeyRetrieval: true } : {},
    port: Number(process.env.DB_PORT || 3306),
    name: process.env.DB_NAME || 'brigade',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  },
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  timezone: process.env.TIMEZONE || 'Asia/Karachi',
  lateGraceMinutes: Number(process.env.LATE_GRACE_MINUTES || 10),
  shortLeaveMaxMinutes: Number(process.env.SHORT_LEAVE_MAX_MINUTES || 180),
};

if (!env.jwtSecret || env.jwtSecret.length < 32) {
  console.error('JWT_SECRET is missing or shorter than 32 characters. Set it in backend/.env (see .env.example).');
  process.exit(1);
}

module.exports = env;
