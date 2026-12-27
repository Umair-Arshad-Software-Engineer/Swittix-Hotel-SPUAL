const router = require('express').Router();
const c = require('../controllers/positionController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { allow } = require('../middleware/auth');

const admins = allow('super_admin', 'manager');

router.get('/', c.list);
router.post('/', admins, validate({ body: v.position }), c.create);
router.delete('/:id', admins, validate(), c.remove);

module.exports = router;
