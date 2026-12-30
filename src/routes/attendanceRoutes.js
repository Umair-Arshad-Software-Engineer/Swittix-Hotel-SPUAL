const router = require('express').Router();
const c = require('../controllers/attendanceController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { allow, leadersOnly } = require('../middleware/auth');

const staff = allow('manager', 'sub_manager', 'worker');

router.post('/clock-in', staff, c.clockIn);
router.post('/clock-out', staff, c.clockOut);
router.post('/break', staff, c.toggleBreak);
router.get('/', validate({ query: v.range }), c.list);
router.get('/team-summary', leadersOnly, validate({ query: v.range }), c.teamSummary);
router.get('/timesheets', leadersOnly, validate({ query: v.range }), c.timesheets);
router.get('/export', leadersOnly, validate({ query: v.range }), c.exportCsv);
router.post('/approve', leadersOnly, validate({ body: v.approveAttendance }), c.approve);
router.post('/', leadersOnly, validate({ body: v.createAttendance }), c.create);
router.patch('/:id', leadersOnly, validate({ body: v.updateAttendance }), c.update);

module.exports = router;
