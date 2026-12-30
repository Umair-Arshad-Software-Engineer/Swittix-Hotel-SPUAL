const router = require('express').Router();
const c = require('../controllers/announcementController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.get('/', c.list);
router.post('/', leadersOnly, validate({ body: v.announcement }), c.create);
router.post('/:id/read', validate(), c.markRead);
router.get('/:id/readers', leadersOnly, validate(), c.readers);
router.delete('/:id', leadersOnly, validate(), c.remove);

module.exports = router;
