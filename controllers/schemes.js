const Scheme = require('../models/Scheme');
const { notFound } = require('../middleware/errors');
const { types, statuses } = Scheme;

const formatDay = value => new Date(value + 'T00:00:00Z').toLocaleDateString('en-IN', {
  dateStyle: 'medium', timeZone: 'Asia/Kolkata'
});

exports.publicPage = async (req, res) => {
  const entries = await Scheme.find({ status: 'published' })
    .select('-_id title summary type sourceUrl lastReviewed').sort({ lastReviewed: -1, _id: -1 }).lean();
  res.render('schemes', { page: 'schemes', title: 'Schemes & announcements', entries, types, formatDay });
};

exports.list = async (req, res) => {
  const entries = await Scheme.find().sort({ updatedAt: -1, _id: -1 }).lean();
  res.render('admin-schemes', { page: 'admin', title: 'Schemes & announcements', entries, types, statuses, formatDay });
};

function renderForm(res, item, fields, error = '') {
  res.status(error ? 422 : 200).render('scheme-form', {
    page: 'admin', title: item ? 'Edit entry' : 'New entry', item, fields, types, statuses,
    today: Scheme.today(), error
  });
}

exports.newForm = (req, res) => renderForm(res, null, {
  type: 'scheme', title: '', summary: '', sourceUrl: '', lastReviewed: Scheme.today()
});

exports.load = async (req, res, next) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return notFound(req, res);
  const entry = await Scheme.findById(req.params.id);
  if (!entry) return notFound(req, res);
  res.locals.entry = entry;
  next();
};
exports.editForm = (req, res) => renderForm(res, res.locals.entry, res.locals.entry);

function conflict(res) {
  return res.status(409).render('error', {
    title: 'Entry changed', page: 'schemes', message: 'Reopen this entry to review the latest changes.'
  });
}

async function save(res, entry) {
  entry.updatedBy = res.locals.account._id;
  try {
    await entry.save();
  } catch (error) {
    if (error.name === 'VersionError' || error.name === 'DocumentNotFoundError') return conflict(res);
    if (error.name === 'ValidationError') {
      const message = error.errors.sourceUrl ? 'Use a valid HTTP or HTTPS source link without login details.' :
        error.errors.lastReviewed ? 'Choose a valid review date no later than today.' :
        'Select an entry type and provide a title up to 140 characters and a summary up to 1,200 characters.';
      return renderForm(res, res.locals.entry, entry, message);
    }
    throw error;
  }
  res.redirect(303, '/admin/schemes');
}

exports.save = (req, res) => {
  const current = res.locals.entry;
  if (current && req.body.version !== String(current.__v)) return conflict(res);
  const fields = {};
  for (const key of ['title', 'type', 'summary', 'sourceUrl', 'lastReviewed']) {
    fields[key] = typeof req.body[key] === 'string' ? req.body[key].trim() : '';
  }
  const entry = current || new Scheme();
  entry.set(fields);
  return save(res, entry);
};

function setStatus(status) {
  return (req, res) => {
    const { entry } = res.locals;
    if (req.body.version !== String(entry.__v)) return conflict(res);
    entry.status = status;
    return save(res, entry);
  };
}

exports.publish = setStatus('published');
exports.archive = setStatus('archived');
