const mongoose = require('mongoose');
const { randomBytes } = require('node:crypto');

const topics = ['Incorrect details', 'Wrong location', 'Spam or misleading content', 'Other'];
const statuses = { pending: 'Awaiting review', dismissed: 'Dismissed', hidden: 'Listing hidden', restored: 'Restriction lifted' };
const decision = new mongoose.Schema({
  officerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  at: { type: Date, default: Date.now }
}, { _id: false });

// The public form identifies a listing by its public URL only.
const report = new mongoose.Schema({
  reference: { type: String, unique: true, immutable: true, default: () => 'RPT-' + randomBytes(8).toString('hex').toUpperCase() },
  publicId: { type: String, required: true, immutable: true },
  shopName: { type: String, required: true, maxlength: 100 },
  topic: { type: String, enum: topics, required: true },
  message: { type: String, required: true, trim: true, maxlength: 1000 },
  status: { type: String, enum: Object.keys(statuses), default: 'pending' },
  review: decision,
  restoration: decision
}, { timestamps: true });

report.index({ publicId: 1, status: 1 });
report.index({ publicId: 1, topic: 1, message: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
report.index({ publicId: 1 }, { unique: true, partialFilterExpression: { status: 'hidden' } });
report.statics.topics = topics;
report.statics.statuses = statuses;

module.exports = mongoose.model('ListingReport', report);
