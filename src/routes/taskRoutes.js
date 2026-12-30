const router = require('express').Router();
const c = require('../controllers/taskController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.get('/', validate({ query: v.taskList }), c.list);
router.post('/', leadersOnly, validate({ body: v.task }), c.create);
router.patch('/:id', leadersOnly, validate({ body: v.task.partial(), partial: true }), c.update);
router.patch('/:id/my-status', validate({ body: v.taskStatus }), c.setMyStatus);
router.patch('/:id/items/:itemId', validate({ body: v.taskItem }), c.setItem);
router.delete('/:id', leadersOnly, validate(), c.remove);

module.exports = router;
