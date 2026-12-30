const env = require('./config/env');
const app = require('./app');
const { hasWebApp } = require('./webApp');
const setup = require('./scripts/setup');
const { startJobs } = require('./jobs');
const { isPushOn } = require('./utils/push');

// Setup runs on every start. It only adds what is missing, so new tables appear after an update.
setup()
  .then(() => {
    const server = app.listen(env.port, '0.0.0.0', () => console.log(`SPAUL API running on port ${env.port}`));
    // Keep the phone's connection open between taps, so each page does not have to connect again
    server.keepAliveTimeout = 65 * 1000;
    console.log(isPushOn ? 'Alerts for the Android app are on.' : 'Alerts for the Android app are off. Set FIREBASE_KEY_FILE in .env to turn them on.');
    console.log(hasWebApp ? 'The web app is in the public folder and is being served.' : 'There is no web app in the public folder.');
    startJobs();
  })
  .catch((err) => {
    console.error(`Could not start. MySQL at ${env.db.host}:${env.db.port}, database "${env.db.name}": ${err.message}`);
    console.error('Check that MySQL is running and that the details in backend/.env are right.');
    process.exit(1);
  });
