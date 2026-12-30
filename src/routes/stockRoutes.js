const router = require('express').Router();
const c = require('../controllers/stockController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { allow, leadersOnly } = require('../middleware/auth');

const owner = allow('super_admin');

router.get('/', c.list);
router.post('/', validate({ body: v.stockRequest }), c.create);
router.post('/categories', owner, validate({ body: v.stockCategory }), c.addCategory);
router.patch('/categories/:id', owner, validate({ body: v.stockCategory }), c.renameCategory);
router.delete('/categories/:id', owner, validate(), c.removeCategory);
router.post('/:id/bought', leadersOnly, validate(), c.bought);
router.delete('/:id', validate(), c.remove);

module.exports = router;
