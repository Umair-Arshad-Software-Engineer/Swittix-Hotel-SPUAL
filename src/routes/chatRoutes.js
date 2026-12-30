const router = require('express').Router();
const c = require('../controllers/chatController');
const v = require('../validators');
const validate = require('../middleware/validate');

router.get('/', c.list);
router.get('/people', c.people);
router.post('/', validate({ body: v.chat }), c.create);
router.put('/:id', validate({ body: v.chat }), c.update);
router.delete('/:id/me', validate(), c.leave);
router.get('/:id/messages', validate({ query: v.messageList }), c.messages);
router.post('/:id/messages', validate({ body: v.message }), c.send);

module.exports = router;
