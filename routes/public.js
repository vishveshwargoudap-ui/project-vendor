const router = require('express').Router();
const portal = require('../controllers/portal');
const { rateLimit } = require('express-rate-limit');
const { checkCsrf } = require('../middleware/access');
const reports = require('../controllers/reports');
const limitReports = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false,
  message: 'Too many listing reports. Please try again in 15 minutes.'
});

router.get('/', portal.home);
router.get('/help', require('../controllers/complaints').help);
router.get('/vendors', portal.vendors);
router.post('/vendors/nearby', portal.nearby);
router.get('/vendors/:publicId', portal.stall);
router.get('/vendors/:publicId/report', reports.form);
router.post('/vendors/:publicId/report', limitReports, checkCsrf, reports.create);
router.get('/schemes', require('../controllers/schemes').publicPage);
router.get('/track', portal.preview);

module.exports = router;
