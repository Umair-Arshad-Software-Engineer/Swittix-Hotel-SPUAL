const env = require('./config/env');
const app = require('./app');
const setup = require('./scripts/setup');

// Setup runs on every start. It only adds what is missing, so new tables appear after an update.
setup()
  .then(() => app.listen(env.port, '0.0.0.0', () => console.log(`Brigade API running on port ${env.port}`)))
  .catch((err) => {
    console.error(`Could not start. MySQL at ${env.db.host}:${env.db.port}, database "${env.db.name}": ${err.message}`);
    console.error('Check that MySQL is running and that the details in backend/.env are right.');
    process.exit(1);
  });
