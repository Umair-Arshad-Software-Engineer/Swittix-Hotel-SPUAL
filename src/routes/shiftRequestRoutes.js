const router = require('express').Router();
const c = require('../controllers/shiftRequestController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.get('/', validate({ query: v.shiftRequestList }), c.list);
router.post('/', validate({ body: v.createShiftRequest }), c.create);
router.patch('/:id/review', leadersOnly, validate({ body: v.reviewShiftRequest }), c.review);
router.patch('/:id/cancel', validate(), c.cancel);

module.exports = router;
// /sdkajslkjdlaksd