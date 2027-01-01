const db = require('../config/db');
const directory = require('../services/directory');
const { pointFromForm, radii } = require('../services/location');
const { wards: areas } = require('../models/Application').optionsForForm;
const { notFound } = require('../middleware/errors');
const applications = require('./applications');

const trackingPreview = {
  title: 'Track application',
  intro: 'Your dashboard shows the current status of your demo application.',
  steps: [
    'Sign in to the account you used to apply.',
    'Open your vendor dashboard.',
    'Choose View application status or open a past application to see your reference and decision history.'
  ],
  note: 'If an officer requests changes, read their reason and choose Edit and resubmit. Your reference stays the same.'
};

exports.home = (req, res) => res.render('home', { title: 'Street vendor portal', page: 'home' });

exports.health = async (req, res) => {
  const ready = await db.isHealthy();
  res.set('Cache-Control', 'no-store').status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'unavailable',
    database: ready ? 'connected' : 'unavailable'
  });
};

exports.preview = (req, res) => {
  if (res.locals.account?.role === 'vendor') return applications.lookup(req, res);
  if (req.query.reference !== undefined) return res.redirect(303, '/login');
  res.render('preview', { ...trackingPreview, page: 'preview' });
};

exports.vendors = (req, res) => renderResults(res, req.query);

// Read-only POST keeps customer coordinates out of URLs, history and pagination links.
exports.nearby = (req, res) => {
  const { latitude, longitude, radius, ...params } = req.body || {};
  const point = pointFromForm({ latitude, longitude });
  if (!point || typeof radius !== 'string' || !radii.some(km => String(km) === radius) ||
      Object.keys(req.query).length) return res.sendStatus(400);
  return renderResults(res, params, { point, km: Number(radius) });
};

async function renderResults(res, params, nearby) {
  const { q = '', area = '', availability = '', page = '1' } = params;
  const valid = Object.keys(params).every(key => ['q', 'area', 'availability', 'page'].includes(key)) &&
    typeof q === 'string' && q.length <= 60 && !/[\x00-\x1f\x7f]/.test(q) &&
    (area === '' || areas.includes(area)) && ['', 'available'].includes(availability) &&
    typeof page === 'string' && /^[1-9]\d{0,3}$/.test(page) && Number(page) <= directory.maxPage;
  const view = { title: 'Find vendors', page: 'vendors', areas, valid, radii, radius: nearby?.km };
  if (!valid) {
    if (nearby) return res.sendStatus(400);
    return res.status(400).render('vendors', { ...view, q: '', area: '', availability: '' });
  }
  const filters = { q: q.trim(), area, availability };
  const current = Number(page);
  const result = await directory.search({ ...filters, page: current, nearby });
  const pageUrl = number => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    query.set('page', number);
    return '/vendors?' + query;
  };
  res.render(nearby ? 'partials/vendor-results' : 'vendors', {
    ...view, ...filters, ...result, current, pageUrl
  });
}

exports.stall = async (req, res) => {
  const stall = await directory.publicStall(req.params.publicId);
  if (!stall) return notFound(req, res);
  res.render('stall', { title: stall.shopName, page: 'vendors', stall });
};
