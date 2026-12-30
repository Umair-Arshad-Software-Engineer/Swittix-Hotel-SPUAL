const router = require('express').Router();
const c = require('../controllers/payController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { allow } = require('../middleware/auth');

router.get('/mine', validate({ query: v.month }), c.mine);

// Everything below is for the super admin alone
router.use(allow('super_admin'));
router.get('/', validate({ query: v.month }), c.list);
router.get('/people/:id', validate({ query: v.month }), c.person);
router.post('/people/:id/rates', validate({ body: v.payRate }), c.setRate);
router.delete('/rates/:id', validate(), c.removeRate);
router.post('/adjustments', validate({ body: v.payAdjustment }), c.adjust);
router.delete('/adjustments/:id', validate(), c.removeAdjustment);
router.post('/people/:id/paid', validate({ body: v.payMonth }), c.pay);
router.post('/people/:id/unpaid', validate({ body: v.month }), c.undoPay);

module.exports = router;
