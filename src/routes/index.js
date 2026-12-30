const router = require('express').Router();
const { requireLogin, requireOwnPassword } = require('../middleware/auth');

router.get('/health', (req, res) => res.json({ ok: true }));
router.use('/auth', require('./authRoutes'));

// Everything below needs a signed-in person who has set their own password
router.use(requireLogin, requireOwnPassword);
router.get('/dashboard', require('../controllers/dashboardController').get);
router.use('/users', require('./userRoutes'));
router.use('/positions', require('./positionRoutes'));
router.use('/shifts', require('./shiftRoutes'));
router.use('/shift-requests', require('./shiftRequestRoutes'));
router.use('/attendance', require('./attendanceRoutes'));
router.use('/leaves', require('./leaveRoutes'));
router.use('/tasks', require('./taskRoutes'));
router.use('/routines', require('./routineRoutes'));
router.use('/announcements', require('./announcementRoutes'));
router.use('/chats', require('./chatRoutes'));
router.use('/notifications', require('./notificationRoutes'));

module.exports = router;
