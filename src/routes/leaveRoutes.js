const router = require('express').Router();
const c = require('../controllers/leaveController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.get('/', validate({ query: v.leaveList }), c.list);
router.get('/balance', validate({ query: v.leaveBalance }), c.balance);
router.post('/', validate({ body: v.createLeave }), c.create);
router.patch('/:id/review', leadersOnly, validate({ body: v.reviewLeave }), c.review);
router.patch('/:id/cancel', validate(), c.cancel);

module.exports = router;
