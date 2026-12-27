const env = require('./config/env');
const app = require('./app');
const { sequelize } = require('./models');

sequelize.authenticate()
  .then(() => app.listen(env.port, '0.0.0.0', () => console.log(`Brigade API running on http://localhost:${env.port}/api`)))
  .catch((err) => {
    console.error(`Could not connect to MySQL at ${env.db.host}:${env.db.port}. ${err.message}`);
    console.error('Is MySQL running, are the details in backend/.env right, and have you run "npm run db:setup"?');
    process.exit(1);
  });
