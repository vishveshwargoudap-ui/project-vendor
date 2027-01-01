const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { requireRole, loadOwnedVendor, checkCsrf } = require('../middleware/access');
const accounts = require('../controllers/accounts');

module.exports = function accountRoutes() {
  const router = Router();
  const limitAttempts = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).render('error', {
        title: 'Too many attempts', page: 'error',
        message: 'Please wait 15 minutes before trying again.'
      });
    }
  });

  const limitCodes = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5,
    keyGenerator: (req, res) => res.locals.loginIdentity.userId,
    standardHeaders: 'draft-7', legacyHeaders: false,
    handler(req, res) {
      res.status(429).render('error', {
        title: 'Too many sign-in codes', page: 'error',
        message: 'Please wait 15 minutes before requesting another code.'
      });
    }
  });

  router.get(['/register', '/login', '/officer'], accounts.showForm);
  router.post('/register', checkCsrf, limitAttempts, accounts.register);
  router.post(['/login', '/officer'], checkCsrf, limitAttempts, accounts.login, limitCodes, accounts.sendLoginCode);
  router.get('/login/verify', accounts.requirePendingLogin, accounts.showVerification);
  router.post('/login/verify', checkCsrf, accounts.requirePendingLogin, accounts.verifyLogin);
  router.post('/login/resend', checkCsrf, accounts.requirePendingLogin, limitCodes, accounts.sendLoginCode);
  router.post('/logout', checkCsrf, accounts.logout);

  const owner = [requireRole('vendor'), loadOwnedVendor];
  router.get('/dashboard', ...owner, accounts.dashboard);
  router.post('/profile', ...owner, checkCsrf, accounts.saveProfile);

  return router;
};
