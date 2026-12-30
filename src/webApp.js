// The web version of the app: what "flutter build web" makes, copied into the public folder.
// It is served by this same server, so one address is enough for both.
const fs = require('fs');
const path = require('path');
const express = require('express');

const folder = path.join(__dirname, '../public');
const hasWebApp = fs.existsSync(path.join(folder, 'index.html'));

const webApp = express.static(folder, {
  index: 'index.html',
  setHeaders(res, file) {
    // Always ask if there is a newer version; unchanged files are not sent again
    res.setHeader('Cache-Control', /[\\/](icons|canvaskit)[\\/]/.test(file) ? 'public, max-age=86400' : 'no-cache');
  },
});

module.exports = { webApp, hasWebApp };
