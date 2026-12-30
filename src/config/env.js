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
  // The service account key from Firebase. Without it the app works, but phones get no alerts.
  // Email address for the push services to write to. The super admin's email is used when this is empty.
  webPushContact: process.env.WEB_PUSH_CONTACT || '',
  firebaseKeyFile: process.env.FIREBASE_KEY_FILE || '',
  timezone: process.env.TIMEZONE || 'Asia/Karachi',
  lateGraceMinutes: Number(process.env.LATE_GRACE_MINUTES || 10),
  // A shift clocked in and out within this many minutes of the plan is approved by itself
  autoApproveMinutes: Number(process.env.AUTO_APPROVE_MINUTES || 5),
  // How long before a shift its reminder is sent
  reminderMinutes: Number(process.env.REMINDER_MINUTES || 60),
  // Limits that autofill keeps to
  maxWeekHours: Number(process.env.MAX_WEEK_HOURS || 48),
  minRestHours: Number(process.env.MIN_REST_HOURS || 8),
  shortLeaveMaxMinutes: Number(process.env.SHORT_LEAVE_MAX_MINUTES || 180),
};

if (!env.jwtSecret || env.jwtSecret.length < 32) {
  console.error('JWT_SECRET is missing or shorter than 32 characters. Set it in backend/.env (see .env.example).');
  process.exit(1);
}

module.exports = env;
