const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const routes = require('./routes');
const { webApp } = require('./webApp');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();
// Nginx on this same machine passes on the visitor's real address
app.set('trust proxy', 'loopback');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      // Flutter draws the app with WebAssembly, and gets letters it is missing from Google
      scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'https://www.gstatic.com'],
      connectSrc: ["'self'", 'https://www.gstatic.com', 'https://fonts.gstatic.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      workerSrc: ["'self'", 'blob:'],
      // Without a domain the server is plain HTTP, and this would stop the web app from loading
      upgradeInsecureRequests: null,
    },
  },
}));
app.use(cors()); // tokens travel in a header, not in cookies, so any origin is safe
app.use(express.json({ limit: '100kb' }));
app.use('/api', routes);
app.use(webApp);
app.use(notFound);
app.use(errorHandler);

module.exports = app;
