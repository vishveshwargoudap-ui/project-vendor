const { Router } = require('express');
const path = require('node:path');
const os = require('node:os');
const { requireRole, loadOwnedVendor, checkCsrf } = require('../middleware/access');
const { parseDocuments } = require('../middleware/documents');
const applications = require('../controllers/applications');

module.exports = function applicationRoutes(root = path.join(os.homedir(), '.vendorsetu', 'documents')) {
  const router = Router();
  const vendor = [requireRole('vendor'), loadOwnedVendor, applications.loadApplication];
  router.use((req, res, next) => {
    res.locals.documentRoot = root;
    next();
  });
  router.get('/new', ...vendor, applications.edit);
  router.get('/lookup', requireRole('vendor'), applications.lookup);
  router.post(['/draft', '/review'], ...vendor, parseDocuments, checkCsrf, applications.saveDraft);
  router.get('/review', ...vendor, applications.review);
  router.post('/', ...vendor, checkCsrf, applications.submit);
  router.get(['/documents/:id', '/documents/:id/:view'], applications.serveDocument);
  router.get('/:id', applications.status);
  return router;
};
