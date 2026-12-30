const router = require('express').Router();
const c = require('../controllers/shiftController');
const plan = require('../controllers/scheduleController');
const v = require('../validators');
const validate = require('../middleware/validate');
const { leadersOnly } = require('../middleware/auth');

router.get('/', validate({ query: v.range }), c.list);
router.get('/team', leadersOnly, validate({ query: v.range }), c.listTeam);
router.post('/', leadersOnly, validate({ body: v.createShifts }), c.create);

// Building the week
router.post('/publish', leadersOnly, validate({ body: v.week }), plan.publish);
router.delete('/drafts', leadersOnly, validate({ query: v.week }), plan.clearDrafts);
router.post('/copy-week', leadersOnly, validate({ body: v.copyWeek }), plan.copyWeek);
router.post('/autofill', leadersOnly, validate({ body: v.week }), plan.autofill);
router.get('/needs', leadersOnly, plan.listNeeds);
router.post('/needs', leadersOnly, validate({ body: v.staffNeed }), plan.createNeed);
router.put('/needs/:id', leadersOnly, validate({ body: v.staffNeed }), plan.updateNeed);
router.delete('/needs/:id', leadersOnly, validate(), plan.removeNeed);

// Finding someone else for a shift
router.get('/cover-requests', leadersOnly, plan.listCover);
router.get('/:id/candidates', leadersOnly, validate(), plan.candidates);
router.post('/:id/assign', leadersOnly, validate({ body: v.assignShift }), plan.assign);
router.post('/:id/cover', validate({ body: v.cover }), plan.askCover);
router.delete('/:id/cover', validate(), plan.cancelCover);
router.post('/:id/cover/reject', leadersOnly, validate(), plan.rejectCover);

router.patch('/:id', leadersOnly, validate({ body: v.updateShift, partial: true }), c.update);
router.delete('/:id', leadersOnly, validate(), c.remove);

module.exports = router;
