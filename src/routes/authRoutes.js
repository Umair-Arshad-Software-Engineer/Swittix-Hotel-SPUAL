const router = require('express').Router();
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const c = require('../controllers/authController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { requireLogin } = require('../middleware/auth');

// Slows down password guessing. The limit is per account name and address, because
// everyone in the restaurant may share one Wi-Fi address.
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${req.data.login.toLowerCase().replace(/[\s()-]/g, '')}`,
  message: { message: 'Too many wrong tries. Wait 15 minutes.' },
});

router.post('/login', validate({ body: v.login }), loginLimit, c.login);
router.get('/me', requireLogin, c.me);
router.patch('/me/language', requireLogin, validate({ body: v.language }), c.setLanguage);
router.post('/change-password', requireLogin, validate({ body: v.changePassword }), c.changePassword);

module.exports = router;
