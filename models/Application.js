const mongoose = require('mongoose');
const Notification = require('./Notification');
const { randomUUID } = require('node:crypto');

const trades = ['Fruit and vegetables', 'Flowers', 'Prepared food', 'Drinks', 'Clothing', 'Household goods', 'Services', 'Other'];
const wards = ['Basavanagudi', 'Indiranagar', 'Jayanagar'];
const maxDocuments = 3;
const maxBytes = 2 * 1024 * 1024;
const userId = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };
const statuses = {
  pending: 'Pending review', changes_requested: 'Changes requested', approving: 'Approval in progress',
  approved: 'Approved', rejected: 'Rejected'
};
const types = { registration: 'New registration', renewal: 'Renewal', correction: 'Correction' };
const openStatuses = ['draft', 'pending', 'changes_requested', 'approving'];
const eventSchema = new mongoose.Schema({
  previousStatus: String, status: String, at: Date, reason: String,
  reviewerId: userId, reviewerName: String
}, { _id: false });

const applicationSchema = new mongoose.Schema({
  ownerId: { ...userId, required: true, immutable: true },
  type: { type: String, enum: Object.keys(types), default: 'registration' },
  recordId: { type: mongoose.Schema.Types.ObjectId, ref: 'MunicipalRecord' },
  registrationNumber: String,
  history: [eventSchema],
  pendingNotices: { type: [Notification.pendingEvent], default: undefined, select: false },
  approval: eventSchema,
  personal: {
    name: { type: String, required: true },
    email: { type: String, required: true },
    mobile: { type: String, required: true }
  },
  shopName: { type: String, maxlength: 100, default: '' },
  trade: { type: String, enum: ['', ...trades], default: '' },
  ward: { type: String, enum: ['', ...wards], default: '' },
  location: { type: String, maxlength: 140, default: '' },
  documents: [{
    _id: { type: String, default: () => randomUUID() },
    name: { type: String, required: true, maxlength: 120 },
    format: { type: String, required: true, enum: ['pdf', 'jpeg', 'png'] },
    size: { type: Number, required: true, min: 1, max: maxBytes }
  }],
  reviewerIds: [userId],
  status: { type: String, enum: ['draft', ...Object.keys(statuses)], default: 'draft' },
  reference: { type: String, unique: true, sparse: true },
  consent: { type: Boolean, default: false },
  submittedAt: Date
}, { timestamps: true, optimisticConcurrency: true });

applicationSchema.index({ ownerId: 1 }, {
  name: 'one_open_application', unique: true, partialFilterExpression: { status: { $in: openStatuses } }
});
applicationSchema.index({ reviewerIds: 1, status: 1, submittedAt: 1 });
applicationSchema.index({ 'pendingNotices.recipientId': 1 }, { sparse: true });
applicationSchema.statics.optionsForForm = { trades, wards, maxDocuments, maxBytes, types, statuses, openStatuses };
applicationSchema.methods.timeline = function () {
  const events = [...this.history];
  // Early submissions predate the history field.
  if (this.submittedAt && events[0]?.status !== 'pending' &&
      (!events.length || this.submittedAt <= events[0].at)) {
    events.unshift({ status: 'pending', previousStatus: 'draft', at: this.submittedAt });
  }
  if (this.status === 'approving' && this.approval) {
    events.push({ status: 'approving', at: this.approval.at });
  }
  return events;
};

// Upgrade only the original one-per-owner constraint, after its replacement exists.
applicationSchema.statics.prepareIndexes = async function () {
  await this.init();
  const indexes = await this.collection.indexes();
  const legacy = indexes.find(index => index.name === 'ownerId_1' && index.unique &&
    index.key.ownerId === 1 && !index.partialFilterExpression);
  if (legacy && indexes.some(index => index.name === 'one_open_application' && index.unique)) {
    await this.collection.dropIndex(legacy.name);
  }
};

module.exports = mongoose.model('Application', applicationSchema);
