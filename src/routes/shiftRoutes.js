const router = require('express').Router();
const c = require('../controllers/shiftController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.get('/', validate({ query: v.range }), c.list);
router.get('/team', leadersOnly, validate({ query: v.range }), c.listTeam);
router.post('/', leadersOnly, validate({ body: v.createShifts }), c.create);
router.patch('/:id', leadersOnly, validate({ body: v.updateShift, partial: true }), c.update);
router.delete('/:id', leadersOnly, validate(), c.remove);

module.exports = router;
