const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { requireRole, loadOwnedVendor, checkCsrf } = require('../middleware/access');
const records = require('../controllers/records');

module.exports = function recordRoutes() {
  const router = Router();
  const limitRequests = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5,
    keyGenerator: (req, res) => res.locals.account._id.toString(),
    standardHeaders: 'draft-7', legacyHeaders: false,
    handler(req, res) {
      res.status(429).render('error', {
        title: 'Too many code requests', page: 'error',
        message: 'Wait 15 minutes before requesting another code.'
      });
    }
  });
  const owner = [requireRole('vendor'), loadOwnedVendor];
  router.get('/me', ...owner, records.me);
  router.get('/me/id.pdf', ...owner, records.downloadId);
  router.get('/link', ...owner, records.show);
  router.post('/link/request', ...owner, checkCsrf, limitRequests, records.requestCode);
  router.post('/link/verify', ...owner, checkCsrf, records.verifyCode);
  router.get('/support', ...owner, records.support);
  router.post('/support', ...owner, checkCsrf, records.support);
  return router;
};
