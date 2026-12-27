// Runs the API with PM2: pm2 start ecosystem.config.js
module.exports = {
  apps: [{
    name: 'brigade-api',
    script: 'src/server.js',
    cwd: __dirname,
    // One copy only: the limit on wrong passwords is counted in memory
    instances: 1,
    exec_mode: 'fork',
    env: { NODE_ENV: 'production' },
    // If MySQL is not up yet (for example after a reboot), wait and try again
    restart_delay: 5000,
    max_restarts: 50,
    max_memory_restart: '300M',
    time: true, // adds the time to each log line
  }],
};
