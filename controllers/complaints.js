const Complaint = require('../models/Complaint');
const User = require('../models/User');
const { notFound } = require('../middleware/errors');
const { date } = require('../services/registration');
const notifications = require('../services/notifications');

const text = value => typeof value === 'string' ? value.trim() : '';
const queue = officer => officer ? '/admin/complaints' : '/complaints/mine';
const path = (officer, reference) => (officer ? '/admin' : '') + '/complaints/' + reference;

exports.help = (req, res) => {
  const reported = Boolean(req.session.reportReceived);
  delete req.session.reportReceived;
  res.render('help', { page: 'help', title: 'Help & support', reported });
};

function showForm(res, topic = '', message = '', error = '') {
  res.status(error ? 422 : 200).render('complaint-new', {
    title: 'New complaint', page: 'help', topic, message, error
  });
}

exports.form = (req, res) => showForm(res);
exports.create = async (req, res) => {
  const topic = text(req.body.topic);
  const message = text(req.body.message);
  if (!topic || topic.length > 100 || !message || message.length > 2000) {
    return showForm(res, topic, message, 'Enter a topic up to 100 characters and a message up to 2,000 characters.');
  }
  const officer = await User.demoOfficer();
  const item = await Complaint.create({
    ownerId: res.locals.account._id, officerId: officer?._id, topic, message
  });
  res.redirect(303, path(false, item.reference));
};

exports.list = async (req, res) => {
  const { account } = res.locals;
  const officer = account.role === 'officer';
  const [items, unassigned] = await Promise.all([
    Complaint.find(officer ? { officerId: account._id } : { ownerId: account._id })
      .select('reference status updatedAt topic').sort({ updatedAt: -1 }).lean(),
    // The shared queue cannot reveal the owner, subject or messages before assignment.
    officer ? Complaint.find({ officerId: null, status: 'open' })
      .select('reference createdAt -_id').sort({ createdAt: 1 }).lean() : []
  ]);
  res.render('complaints', {
    page: 'help', title: officer ? 'Complaint queue' : 'My complaints', items, unassigned,
    officer, statuses: Complaint.statuses, date, threadPath: reference => path(officer, reference)
  });
};

function conflict(res) {
  return res.status(409).render('error', {
    page: 'help', title: 'Complaint updated', message: 'The assignment or thread has changed. Reopen the complaint before continuing.'
  });
}

exports.assign = async (req, res) => {
  const reference = req.params.reference;
  const result = await Complaint.updateOne({ reference, officerId: null, status: 'open' },
    { $set: { officerId: res.locals.account._id }, $inc: { __v: 1 } });
  if (!result.matchedCount) return conflict(res);
  res.redirect(303, path(true, reference));
};

async function loadThread(req, res, next) {
  const { account } = res.locals;
  const officer = account.role === 'officer';
  const scope = {
    reference: req.params.reference,
    ...(officer ? { officerId: account._id } : { ownerId: account._id })
  };
  const item = await Complaint.findOne(scope).lean();
  if (!item) return notFound(req, res);
  res.locals.scope = scope;
  Object.assign(res.locals, {
    item, officer, date, status: Complaint.statuses[item.status], page: 'help',
    back: queue(officer), threadPath: path(officer, item.reference)
  });
  next();
}

function renderThread(res, resolving, error = '', message = '') {
  const title = resolving ? 'Resolve complaint' : 'Complaint details';
  res.status(error ? 422 : 200).render('complaint-thread', { resolving, title, error, message });
}

function respond(resolving) {
  return async (req, res) => {
    const { item, account, scope, officer, threadPath } = res.locals;
    if (item.status === 'resolved' || req.body.version !== String(item.__v)) return conflict(res);
    const message = text(req.body.message);
    if (!message || message.length > 2000) {
      return renderThread(res, resolving, 'Write a message of up to 2,000 characters.', message);
    }
    const at = new Date();
    const reply = { message, at, authorId: account._id, role: account.role, resolution: resolving };
    const notice = notifications.supportReply(item, reply);
    const changes = resolving ? { status: 'resolved', resolvedAt: at } :
      { status: officer ? 'in-progress' : item.status };
    const result = await Complaint.updateOne({ ...scope, status: item.status, __v: item.__v }, {
      $set: changes, $push: { replies: reply, ...(notice && { pendingNotices: notice }) }, $inc: { __v: 1 }
    }, { runValidators: true });
    if (!result.matchedCount) return conflict(res);
    if (notice) await notifications.send(Complaint, item._id, notice);
    res.redirect(303, threadPath);
  };
}

exports.thread = [loadThread, (req, res) => renderThread(res, false)];
exports.resolveForm = [loadThread, (req, res) =>
  res.locals.item.status === 'resolved' ? res.redirect(303, res.locals.threadPath) : renderThread(res, true)];
exports.reply = [loadThread, respond(false)];
exports.resolve = [loadThread, respond(true)];
