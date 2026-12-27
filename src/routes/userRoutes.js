const router = require('express').Router();
const c = require('../controllers/userController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { allow, leadersOnly } = require('../middleware/auth');

const admins = allow('super_admin', 'manager');

router.get('/', leadersOnly, c.list);
router.get('/:id', leadersOnly, validate(), c.get);
router.post('/', admins, validate({ body: v.createUser }), c.create);
router.patch('/:id', admins, validate({ body: v.updateUser, partial: true }), c.update);
router.post('/:id/reset-password', admins, validate({ body: v.resetPassword }), c.resetPassword);

module.exports = router;
