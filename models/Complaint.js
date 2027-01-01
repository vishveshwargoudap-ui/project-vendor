const mongoose = require('mongoose');
const Notification = require('./Notification');
const { randomBytes } = require('node:crypto');

const statuses = { open: 'Open', 'in-progress': 'In progress', resolved: 'Resolved' };
const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };
const message = { type: String, required: true, trim: true, maxlength: 2000 };
const reply = new mongoose.Schema({
  authorId: { ...user, required: true },
  role: { type: String, enum: ['vendor', 'officer'], required: true },
  message, at: { type: Date, default: Date.now }, resolution: Boolean
}, { _id: false });

const complaint = new mongoose.Schema({
  reference: { type: String, unique: true, immutable: true, default: () => 'CMP-' + randomBytes(8).toString('hex').toUpperCase() },
  ownerId: { ...user, immutable: true, required: true },
  officerId: { ...user, default: null },
  topic: { type: String, required: true, trim: true, maxlength: 100 },
  message,
  replies: [reply],
  pendingNotices: { type: [Notification.pendingEvent], default: undefined, select: false },
  status: { type: String, enum: Object.keys(statuses), default: 'open' },
  resolvedAt: Date
}, { timestamps: true, optimisticConcurrency: true });

complaint.index({ ownerId: 1, updatedAt: -1 });
complaint.index({ 'pendingNotices.recipientId': 1 }, { sparse: true });
complaint.index({ officerId: 1, updatedAt: -1 });
complaint.statics.statuses = statuses;

module.exports = mongoose.model('Complaint', complaint);
