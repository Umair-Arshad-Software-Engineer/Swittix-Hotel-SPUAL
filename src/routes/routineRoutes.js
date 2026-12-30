const router = require('express').Router();
const c = require('../controllers/routineController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.use(leadersOnly);
router.get('/', c.list);
router.post('/', validate({ body: v.routine }), c.create);
router.put('/:id', validate({ body: v.routine }), c.update);
router.delete('/:id', validate(), c.remove);

module.exports = router;
