const { timingSafeEqual } = require('node:crypto');
const User = require('../models/User');
const Vendor = require('../models/Vendor');

function forbidden(res, message) {
  return res.status(403).render('error', { title: 'Access denied', page: 'error', message });
}

exports.loadAccount = async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const account = req.session.userId ? await User.findById(req.session.userId).lean() : null;
  res.locals.account = account;
  res.locals.csrf = req.session.csrf;
  next();
};

exports.checkCsrf = (req, res, next) => {
  const token = req.body?._csrf;
  const expected = req.session.csrf;
  if (typeof token !== 'string' || !expected || !/^[a-f0-9]{64}$/.test(token) ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
    return forbidden(res, 'Your form has expired. Reopen the page and try again.');
  }
  next();
};

exports.requireRole = role => (req, res, next) => {
  const { account } = res.locals;
  if (!account) return res.redirect(303, role === 'officer' ? '/officer' : '/login');
  if (account.role !== role) return forbidden(res, 'Your account cannot open this workspace.');
  next();
};

exports.loadOwnedVendor = async (req, res, next) => {
  const vendor = await Vendor.findOne({ ownerId: res.locals.account._id });
  if (!vendor) return forbidden(res, 'Please sign in again to load your stall.');
  res.locals.vendor = vendor;
  next();
};
