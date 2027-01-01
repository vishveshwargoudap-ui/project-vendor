const { createHmac, randomInt, randomUUID } = require('node:crypto');
const MunicipalRecord = require('../models/MunicipalRecord');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const sms = require('../config/demo-sms');
const registration = require('../services/registration');
const Application = require('../models/Application');
const { notFound } = require('../middleware/errors');
const makeId = require('../services/demo-id');

const lifetime = 5 * 60 * 1000;
const attempts = 5;

function render(res, step, status = 200, error = '') {
  return res.status(status).render('record-link', {
    page: 'records', title: 'Link an existing record', step, error, attempts,
    minutes: lifetime / 60000
  });
}

function verifier(req, requestId, code) {
  return createHmac('sha256', req.sessionID).update(requestId + ':' + code).digest('hex');
}

exports.show = async (req, res) => {
  const linked = await MunicipalRecord.findOne({ ownerId: res.locals.account._id }).select('reference').lean();
  if (linked) return res.redirect(303, '/dashboard');
  render(res, sms.enabled() ? 'request' : 'unavailable');
};

exports.requestCode = async (req, res) => {
  if (!sms.enabled()) return render(res, 'unavailable', 503);
  const mobile = typeof req.body.mobile === 'string'
    ? req.body.mobile.replace(/[\s-]/g, '').replace(/^\+91/, '') : '';
  if (!/^[6-9]\d{9}$/.test(mobile)) {
    return render(res, 'request', 422, 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.');
  }
  const requesterId = res.locals.account._id;
  if (await MunicipalRecord.exists({ ownerId: requesterId })) return res.redirect(303, '/dashboard');

  const requestId = randomUUID();
  const code = randomInt(1_000_000).toString().padStart(6, '0');
  const challenge = {
    requestId, requesterId, verifier: verifier(req, requestId, code),
    expiresAt: new Date(Date.now() + lifetime), remaining: attempts
  };
  // Replace the previous challenge only on an unclaimed record. Never send
  // to a separate, caller-supplied destination.
  const record = await MunicipalRecord.findOneAndUpdate(
    { mobile, ownerId: null }, { $set: { challenge } }, { returnDocument: 'after' }
  ).select('mobile +challenge');
  if (record) await sms.send(record, code);
  req.session.recordRequest = { requestId, mobile };
  render(res, 'verify');
};

exports.verifyCode = async (req, res) => {
  if (!sms.enabled()) return render(res, 'unavailable', 503);
  const invalid = () => render(res, 'verify', 422, 'That code is invalid or expired. Try again or request a new code.');
  if (!req.session.recordRequest) return invalid();
  const { requestId, mobile } = req.session.recordRequest;
  const ownerId = res.locals.account._id;
  const code = typeof req.body.code === 'string' && /^\d{6}$/.test(req.body.code) ? req.body.code : '';
  const active = {
    mobile, ownerId: null, 'challenge.requestId': requestId, 'challenge.requesterId': ownerId,
    'challenge.remaining': { $gt: 0 }, 'challenge.expiresAt': { $gt: new Date() }
  };
  const digest = verifier(req, requestId, code);
  // One conditional write verifies, claims and consumes. Competing requests
  // cannot pass the same predicate after success, even on standalone MongoDB.
  let linked;
  try {
    const linkedAt = new Date();
    linked = await MunicipalRecord.findOneAndUpdate(
      { ...active, 'challenge.verifier': digest },
      { $set: { ownerId, linkedAt, expiresAt: registration.nextExpiry(linkedAt) }, $unset: { challenge: 1 } }
    );
  } catch (error) {
    if (error.code === 11000) return invalid(); // A different session linked this account first.
    throw error;
  }
  if (!linked) {
    await MunicipalRecord.updateOne(
      { ...active, 'challenge.verifier': { $ne: digest } },
      { $inc: { 'challenge.remaining': -1 } }
    );
    return invalid();
  }
  delete req.session.recordRequest;
  res.redirect(303, '/dashboard');
};

exports.me = async (req, res) => {
  const ownerId = res.locals.account._id;
  const record = await MunicipalRecord.findOne({ ownerId }).lean();
  if (!record) return notFound(req, res);
  const applications = await Application.find({ ownerId, $or: [
    { recordId: record._id }, { status: { $in: Application.optionsForForm.openStatuses } }
  ] }).select('reference type submittedAt status').sort({ createdAt: -1 });
  const expiresAt = registration.expiry(record);
  res.render('record', {
    title: 'My registration', page: 'records', record, applications,
    open: applications.find(item => Application.optionsForForm.openStatuses.includes(item.status)),
    status: registration.status(expiresAt, record.status), expiresAt, date: registration.date
  });
};

exports.downloadId = async (req, res) => {
  const record = await registration.forPrinting(res.locals.account._id);
  if (!record) return notFound(req, res);
  // Never trust an incoming Host or forwarded-host header for a printed URL.
  const production = process.env.NODE_ENV === 'production';
  const base = URL.parse(process.env.PUBLIC_BASE_URL || (production ? '' : 'http://127.0.0.1:' + req.socket.localPort));
  if (!base || base.username || base.password ||
      (base.protocol !== 'https:' && (production || base.protocol !== 'http:'))) {
    return res.status(503).render('error', {
      page: 'error', title: 'ID download unavailable', message: 'The verification site address needs to be configured.'
    });
  }
  const url = new URL('/verify/' + record.verificationToken, base.origin);
  const pdf = await makeId(record, res.locals.account.name, url.href);
  res.attachment('VendorSetu-DEMO-' + record.reference + '.pdf').send(pdf);
};

exports.verifyId = async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
  const token = req.params.token;
  const record = /^[A-Za-z0-9_-]{32}$/.test(token) && await MunicipalRecord.findOne({
    verificationToken: token, ownerId: { $ne: null }
  }).select('expiresAt status -_id').lean();
  const expiresAt = record?.expiresAt;
  res.status(expiresAt ? 200 : 404).render('verify-id', {
    status: expiresAt ? registration.status(expiresAt, record.status) : 'Unknown',
    expiry: expiresAt ? registration.date(expiresAt) : null
  });
};

exports.support = async (req, res) => {
  const officer = await User.demoOfficer();
  if (req.method === 'POST' && officer) {
    await Vendor.updateOne({ ownerId: res.locals.account._id, 'numberHelp.requestedAt': null }, {
      $set: { numberHelp: { requestedAt: new Date(), officerId: officer._id } }
    });
    return res.redirect(303, '/records/support');
  }
  res.render('record-support', {
    page: 'records', title: 'Changed your mobile number?', canRequest: Boolean(officer)
  });
};
