const router = require('express').Router();
const { requireRole, checkCsrf } = require('../middleware/access');
const complaints = require('../controllers/complaints');

router.use(requireRole('vendor'));
router.get('/new', complaints.form);
router.post(['/', '/new'], checkCsrf, complaints.create);
router.get('/mine', complaints.list);
router.get('/:reference', complaints.thread);
router.post('/:reference/reply', checkCsrf, complaints.reply);

module.exports = router;
