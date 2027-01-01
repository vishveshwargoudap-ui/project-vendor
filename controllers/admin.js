const mongoose = require('mongoose');
const Application = require('../models/Application');
const MunicipalRecord = require('../models/MunicipalRecord');
const Vendor = require('../models/Vendor');
const User = require('../models/User');
const { notFound } = require('../middleware/errors');
const finishApproval = require('../services/approval');
const notifications = require('../services/notifications');
const { statuses, types, wards } = Application.optionsForForm;

const unassigned = { status: 'pending', reviewerIds: { $size: 0 } };
const mine = account => ({ reviewerIds: account._id, status: { $in: Object.keys(statuses) } });
const visible = account => ({ $or: [mine(account), unassigned] });
const officers = () => User.find({ role: 'officer' }).select('name email').sort({ name: 1 }).lean();
const pathFor = item => '/admin/applications/' + item.reference;
const summary = 'reference personal.name shopName trade ward submittedAt status type reviewerIds documents._id documents.format __v';

function conflict(res, message = 'The application has changed. Reopen it before making a decision.') {
  return res.status(409).render('error', { title: 'Review needs attention', page: 'admin', message });
}

async function counts(account) {
  const groups = await Application.aggregate([
    { $match: visible(account) }, { $group: { _id: '$status', count: { $sum: 1 } } }
  ]);
  return Object.fromEntries(groups.map(group => [group._id, group.count]));
}

exports.dashboard = async (req, res) => {
  const { account } = res.locals;
  const [totals, assigned, available, support, unread] = await Promise.all([
    counts(account),
    Application.find({ ...mine(account), status: { $in: ['pending', 'approving'] } })
      .select(summary).sort({ submittedAt: 1 }).limit(6),
    Application.countDocuments(unassigned),
    Vendor.find({ 'numberHelp.officerId': account._id }).select('ownerId numberHelp.requestedAt')
      .populate('ownerId', 'name email').sort({ 'numberHelp.requestedAt': 1 }).lean(),
    notifications.unread(account._id)
  ]);
  res.render('admin', { page: 'admin', title: 'Officer workspace', assigned, support, totals, available, unread });
};

exports.list = async (req, res) => {
  const { account } = res.locals;
  const filters = {
    status: Object.keys(statuses), type: Object.keys(types), ward: wards, assignment: ['mine', 'unassigned']
  };
  const query = {};
  for (const [key, options] of Object.entries(filters)) {
    const value = req.query[key] ?? '';
    if (value !== '' && !options.includes(value)) return res.sendStatus(400);
    query[key] = value;
  }
  const scope = query.assignment === 'mine' ? mine(account) :
    query.assignment === 'unassigned' ? unassigned : visible(account);
  const constraints = [scope];
  if (query.status) constraints.push({ status: query.status });
  if (query.ward) constraints.push({ ward: query.ward });
  if (query.type) constraints.push(query.type === 'registration'
    ? { type: { $in: ['registration', null] } } : { type: query.type });
  const [applications, reviewers, totals] = await Promise.all([
    Application.find({ $and: constraints }).select(summary).sort({ submittedAt: 1 }),
    officers(), counts(account)
  ]);
  res.render('admin-applications', {
    page: 'admin', title: 'Applications', applications, reviewers, query, totals
  });
};

async function showDetail(res, application, error = '') {
  const linked = application.status === 'pending' && application.type === 'registration' &&
    await MunicipalRecord.exists({ ownerId: application.ownerId });
  return res.status(error ? 422 : 200).render('application-summary', {
    application, title: 'Application details', page: 'admin', mode: 'officer', error, linked
  });
}

exports.detail = async (req, res) => {
  const application = await Application.findOne({ ...mine(res.locals.account), reference: req.params.reference });
  if (!application) return notFound(req, res);
  return showDetail(res, application);
};

exports.assign = async (req, res) => {
  const { account } = res.locals;
  const { reviewerId, version } = req.body;
  if (typeof reviewerId !== 'string' || !mongoose.isObjectIdOrHexString(reviewerId) ||
      !await User.exists({ _id: reviewerId, role: 'officer' })) return res.sendStatus(422);
  if (typeof version !== 'string' || !/^\d{1,10}$/.test(version)) return conflict(res);
  const item = await Application.findOneAndUpdate({
    ...visible(account), reference: req.params.reference, status: 'pending', __v: Number(version)
  }, { $set: { reviewerIds: [reviewerId] }, $inc: { __v: 1 } });
  if (!item) return conflict(res);
  res.redirect(303, reviewerId === account._id.toString() ? pathFor(item) : '/admin/applications');
};

exports.decide = async (req, res) => {
  const { account } = res.locals;
  const { decision, version } = req.body;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  const choices = { approve: 'approved', request_changes: 'changes_requested', reject: 'rejected' };
  const scope = { ...mine(account), reference: req.params.reference };
  let application = await Application.findOne(scope);
  if (!application) return notFound(req, res);
  if (typeof decision !== 'string' || !Object.hasOwn(choices, decision)) return res.sendStatus(422);
  if (decision === 'approve' && application.status === 'approved') return res.redirect(303, pathFor(application));
  if (application.status === 'pending') {
    if (String(application.__v) !== version) return conflict(res);
    if (reason.length > 1000 || (decision !== 'approve' && !reason)) {
      return showDetail(res, application, 'Enter a reason of up to 1,000 characters for changes or rejection.');
    }
    const event = {
      previousStatus: 'pending', status: choices[decision], reason, at: new Date(),
      reviewerId: account._id, reviewerName: account.name
    };
    const notice = decision !== 'approve' && notifications.applicationDecision(application, event);
    const change = decision === 'approve'
      ? { $set: { status: 'approving', approval: event } }
      : { $set: { status: event.status, ...(decision === 'request_changes' && { consent: false }) },
          $push: { history: event, pendingNotices: notice } };
    const updated = await Application.findOneAndUpdate(
      { ...scope, status: 'pending', __v: application.__v },
      { ...change, $inc: { __v: 1 } }, { returnDocument: 'after', runValidators: true }
    );
    if (updated && notice) {
      await notifications.send(Application, updated._id, notice);
      return res.redirect(303, pathFor(updated));
    }
    application = updated || await Application.findOne(scope);
  }
  if (decision !== 'approve' || !['approving', 'approved'].includes(application?.status)) return conflict(res);
  if (application.status === 'approving' && !await finishApproval(application)) {
    return conflict(res, 'Check the vendor’s linked record or mobile number before approving. No new record was issued.');
  }
  res.redirect(303, pathFor(application));
};
