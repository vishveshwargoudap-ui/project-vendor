const { randomBytes } = require('node:crypto');
const ListingReport = require('../models/ListingReport');
const directory = require('../services/directory');
const { notFound } = require('../middleware/errors');
const { date } = require('../services/registration');

const { topics, statuses } = ListingReport;
const text = value => typeof value === 'string' ? value.trim() : '';

function showForm(req, res, stall, error = '') {
  req.session.csrf ||= randomBytes(32).toString('hex');
  res.status(error ? 422 : 200).render('listing-report', {
    title: 'Report a listing', page: 'help', csrf: req.session.csrf, stall, topics, error,
    topic: text(req.body?.topic), message: text(req.body?.message)
  });
}

exports.form = async (req, res) => {
  const stall = await directory.publicStall(req.params.publicId);
  if (!stall) return notFound(req, res);
  showForm(req, res, stall);
};

exports.create = async (req, res) => {
  if (req.body.website) return res.sendStatus(400);
  const { publicId } = req.params;
  const stall = await directory.publicStall(publicId);
  if (!stall) return notFound(req, res);
  const topic = text(req.body.topic);
  const message = text(req.body.message);
  if (!topics.includes(topic) || !message || message.length > 1000) {
    return showForm(req, res, stall, 'Choose an issue and describe it in up to 1,000 characters.');
  }
  try {
    await ListingReport.create({ publicId, shopName: stall.shopName, topic, message });
  } catch (error) {
    // Identical pending reports receive the same acknowledgement, including concurrent submissions.
    if (error.code !== 11000 || !error.keyPattern?.message) throw error;
  }
  req.session.reportReceived = true;
  res.redirect(303, '/help');
};

exports.list = async (req, res) => {
  const status = req.query.status ?? 'pending';
  if (typeof status !== 'string' || !Object.hasOwn(statuses, status)) return res.sendStatus(400);
  const reports = await ListingReport.find({ status }).select('reference shopName topic createdAt')
    .sort({ createdAt: 1 }).lean();
  res.render('admin-reports', { title: 'Listing reports', page: 'admin', reports, statuses, status, date });
};

async function reviewPage(res, report, error = '') {
  const stall = await directory.publicStall(report.publicId);
  res.status(error ? 422 : 200).render('report-review', {
    title: 'Review listing report', page: 'admin', report, stall, statuses, date, error
  });
}

exports.detail = async (req, res) => {
  const report = await ListingReport.findOne({ reference: req.params.reference }).lean();
  if (!report) return notFound(req, res);
  return reviewPage(res, report);
};

function conflict(res) {
  return res.status(409).render('error', {
    title: 'Review changed', page: 'reports', message: 'The report or listing has changed. Reopen the report before continuing.'
  });
}

exports.review = async (req, res) => {
  const report = await ListingReport.findOne({ reference: req.params.reference }).lean();
  if (!report) return notFound(req, res);
  const reason = text(req.body.reason);
  const { decision } = req.body;
  const restore = decision === 'restore';
  if (report.status !== (restore ? 'hidden' : 'pending')) return conflict(res);
  if (!['dismiss', 'hide', 'restore'].includes(decision) || !reason || reason.length > 1000) {
    return reviewPage(res, report, 'Select an action and give a reason of up to 1,000 characters.');
  }
  if (decision === 'hide' && !await directory.publicStall(report.publicId)) return conflict(res);
  const status = { dismiss: 'dismissed', hide: 'hidden', restore: 'restored' }[decision];
  try {
    const result = await ListingReport.updateOne({ _id: report._id, status: report.status }, {
      $set: { status, [restore ? 'restoration' : 'review']: { officerId: res.locals.account._id, reason, at: new Date() } }
    }, { runValidators: true });
    if (!result.matchedCount) return conflict(res);
  } catch (error) {
    if (error.code === 11000) return conflict(res);
    throw error;
  }
  res.redirect(303, '/admin/reports/' + report.reference);
};
