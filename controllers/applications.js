const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const sharp = require('sharp');
const Application = require('../models/Application');
const MunicipalRecord = require('../models/MunicipalRecord');
const User = require('../models/User');
const { inspectDocument, storeDocuments, removeDocuments } = require('../middleware/documents');
const { notFound } = require('../middleware/errors');
const { trades, wards, maxDocuments, openStatuses } = Application.optionsForForm;

function showStatus(res, application) {
  return res.redirect(303, '/applications/' + application.reference);
}

exports.loadApplication = async (req, res, next) => {
  const { account, vendor } = res.locals;
  const existing = await Application.findOne({ ownerId: account._id, status: { $in: openStatuses } });
  if (existing && !['draft', 'changes_requested'].includes(existing.status)) return showStatus(res, existing);
  const record = await MunicipalRecord.findOne({ ownerId: account._id })
    .select('reference trade ward shopName location').lean();
  if (!record && ['renewal', 'correction'].includes(req.query.type)) return res.redirect(303, '/records/link');
  res.locals.record = record;
  res.locals.application = existing || new Application({
    ownerId: account._id,
    personal: { name: account.name, email: account.email, mobile: account.mobile },
    type: record ? (req.query.type === 'renewal' ? 'renewal' : 'correction') : 'registration',
    recordId: record?._id,
    trade: record?.trade, ward: record?.ward,
    shopName: record?.shopName ?? vendor.shopName,
    location: record?.location ?? vendor.landmark
  });
  next();
};

function renderEdit(res, errors = {}, saved = false) {
  res.status(Object.keys(errors).length ? 422 : 200).render('application', {
    page: 'application', title: res.locals.record
      ? (res.locals.application.type === 'renewal' ? 'Renew registration' : 'Correct registration')
      : 'Vendor application', trades, wards, errors, saved
  });
}

exports.edit = (req, res) => {
  const saved = Boolean(req.session.draftSaved);
  delete req.session.draftSaved;
  renderEdit(res, {}, saved);
};

function validate(fields, count, complete) {
  const errors = {};
  if (fields.shopName.length > 100) errors.shopName = 'Use up to 100 characters.';
  if ((complete || fields.trade) && !trades.includes(fields.trade)) errors.trade = 'Choose a trade.';
  if ((complete || fields.ward) && !wards.includes(fields.ward)) errors.ward = 'Choose a sample ward.';
  if ((complete || fields.location) && (fields.location.length < 3 || fields.location.length > 140 ||
      !/\p{L}/u.test(fields.location) || /\p{Cc}/u.test(fields.location))) {
    errors.location = 'Describe the stall location in 3 to 140 characters, including a letter.';
  }
  if (count > maxDocuments) errors.documents = 'Keep at most three documents. Remove a saved file to add another.';
  if (complete && !count) errors.documents = 'Add at least one sample document.';
  return errors;
}

async function conflict(res) {
  const latest = await Application.findOne({ ownerId: res.locals.account._id, status: { $in: openStatuses } });
  if (['pending', 'approving'].includes(latest?.status)) return showStatus(res, latest);
  res.status(409).render('error', {
    title: 'Draft changed', page: 'application',
    message: 'Reopen your application to review the latest saved details.'
  });
}

exports.saveDraft = async (req, res) => {
  const { application, documentRoot, record } = res.locals;
  const review = req.path.toLowerCase().replace(/\/$/, '') === '/review';
  if (req.body.version !== String(application.__v ?? -1)) return conflict(res);
  if (!application.isNew && req.body.applicationId !== application.id) return conflict(res);
  if (record) {
    if (!['renewal', 'correction'].includes(req.body.type)) return conflict(res);
    application.type = req.body.type;
    application.recordId = record._id;
    application.registrationNumber = record.reference;
  } else if (application.type !== 'registration' || (req.body.type && req.body.type !== 'registration')) {
    return conflict(res);
  }
  for (const field of ['shopName', 'trade', 'ward', 'location']) {
    if (typeof req.body[field] !== 'string') return res.sendStatus(400);
    application[field] = req.body[field].trim();
  }
  const toRemove = [req.body.remove].flat();
  const removed = application.documents.filter(doc => toRemove.includes(doc._id));
  const files = req.files || [];
  const count = application.documents.length - removed.length + files.length;
  const errors = validate(application, count, review);
  const added = [];
  if (!errors.documents) {
    for (const file of files) {
      const metadata = await inspectDocument(file);
      if (!metadata) {
        errors.documents = 'Choose a valid PDF, JPEG or PNG with a matching extension. Use images up to 16 megapixels.';
        break;
      }
      added.push(application.documents.create(metadata));
    }
  }
  if (Object.keys(errors).length) return renderEdit(res, errors);

  for (const doc of removed) application.documents.pull(doc._id);
  application.documents.push(...added);
  try {
    await storeDocuments(documentRoot, added, files);
    await application.save();
  } catch (error) {
    await removeDocuments(documentRoot, added);
    if (error.code === 11000 || error.name === 'VersionError') return conflict(res);
    throw error;
  }
  // Leave the previous files intact until the versioned draft write succeeds.
  await removeDocuments(documentRoot, removed);
  if (review) return res.redirect(303, '/applications/review');
  req.session.draftSaved = true;
  res.redirect(303, '/applications/new');
};

function renderReview(res, error = '') {
  res.status(error ? 422 : 200).render('application-summary', {
    page: 'application', title: 'Review application', mode: 'review', error
  });
}

exports.review = (req, res) => {
  const { application, record } = res.locals;
  if (String(application.recordId) !== String(record?._id) ||
      Object.keys(validate(application, application.documents.length, true)).length) {
    return res.redirect(303, '/applications/new');
  }
  renderReview(res);
};

exports.submit = async (req, res) => {
  const { application } = res.locals;
  const errors = validate(application, application.documents.length, true);
  if (Object.keys(errors).length) return renderEdit(res, errors);
  if (req.body.applicationId !== application.id || req.body.version !== String(application.__v) ||
      String(application.recordId) !== String(res.locals.record?._id)) return conflict(res);
  if (req.body.consent !== 'yes') return renderReview(res, 'Confirm your consent before submitting.');

  const reviewer = !application.reviewerIds.length && await User.demoOfficer();
  const submittedAt = new Date();
  const history = application.timeline();
  history.push({ previousStatus: application.status, status: 'pending', at: submittedAt });

  // Only the exact draft shown on the review screen may become pending.
  const pending = await Application.findOneAndUpdate(
    { _id: application._id, ownerId: application.ownerId, status: application.status, __v: application.__v },
    { $set: {
      status: 'pending', consent: true, submittedAt, history,
      reference: application.reference || 'VS-' + randomBytes(8).toString('hex').toUpperCase()
    },
    $inc: { __v: 1 }, ...(reviewer && { $addToSet: { reviewerIds: reviewer._id } }) },
    { returnDocument: 'after', runValidators: true }
  );
  if (!pending) return conflict(res);
  showStatus(res, pending);
};

// An assignment alone never grants a vendor access to another vendor's files.
function accessFilter(account) {
  if (account.role === 'vendor') return { ownerId: account._id };
  return { status: { $in: ['pending', 'approving', 'approved', 'rejected'] }, reviewerIds: account._id };
}

exports.lookup = async (req, res) => {
  const ownerId = res.locals.account._id;
  const reference = typeof req.query.reference === 'string' ? req.query.reference.trim().toUpperCase() : '';
  if (/^VS-[A-F0-9]{16}$/.test(reference)) {
    const item = await Application.findOne({ reference, ownerId }).select('reference').lean();
    if (item) return showStatus(res, item);
  } else if (/^(VS-\d{4}|REG-[A-F0-9]{12})$/.test(reference)) {
    if (await MunicipalRecord.exists({ reference, ownerId })) return res.redirect(303, '/records/me');
  }
  const missing = req.query.reference !== undefined;
  res.status(missing ? 404 : 200).render('lookup', {
    page: 'track', title: 'Find a reference', missing
  });
};

exports.status = async (req, res) => {
  const { account } = res.locals;
  const id = req.params.id;
  if (!account) return res.redirect(303, '/login');
  if (!/^(?:VS-[a-f0-9]{16}|[a-f0-9]{24})$/i.test(id)) return notFound(req, res);
  const identifier = id.length === 24 ? { _id: id } : { reference: id.toUpperCase() };
  const application = await Application.findOne({ ...accessFilter(account), ...identifier });
  if (!application?.submittedAt) return notFound(req, res);
  res.render('application-summary', { application, title: 'Application status', page: 'application', mode: 'status', error: '' });
};

exports.serveDocument = async (req, res, next) => {
  const { account, documentRoot } = res.locals;
  if (!account || !/^[a-f0-9-]{36}$/.test(req.params.id)) return notFound(req, res);
  const application = await Application.findOne({ ...accessFilter(account), 'documents._id': req.params.id });
  if (!application) return notFound(req, res);
  const doc = application.documents.id(req.params.id);
  function onSent(error) {
    if (error?.status === 404 && !res.headersSent) return notFound(req, res);
    if (error) next(error);
  }
  const { view } = req.params;
  if (!view) {
    return res.download(doc._id, 'sample-' + doc._id + '.' + doc.format, { root: documentRoot }, onSent);
  }
  if (account.role !== 'officer' || !['jpeg', 'png'].includes(doc.format)) return notFound(req, res);
  if (view === 'thumbnail') {
    try {
      const bytes = await readFile(path.join(documentRoot, doc._id));
      const thumbnail = await sharp(bytes, { limitInputPixels: 16_000_000 }).autoOrient()
        .resize(420, 280, { fit: 'inside', withoutEnlargement: true }).flatten({ background: 'white' })
        .jpeg({ quality: 82 }).toBuffer();
      return res.type('image/jpeg').send(thumbnail);
    } catch (error) {
      if (error.code === 'ENOENT') return notFound(req, res);
      throw error;
    }
  }
  if (view !== 'preview') return notFound(req, res);
  res.sendFile(doc._id, {
    root: documentRoot,
    headers: { 'Content-Type': 'image/' + doc.format, 'Content-Disposition': 'inline' }
  }, onSent);
};
