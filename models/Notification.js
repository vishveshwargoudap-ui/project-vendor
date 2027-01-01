const mongoose = require('mongoose');

const event = {
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  eventId: { type: String, required: true },
  title: { type: String, required: true },
  reference: { type: String, required: true },
  href: { type: String, required: true },
  at: { type: Date, required: true }
};
const schema = new mongoose.Schema({ ...event, readAt: { type: Date, default: null } });
schema.index({ recipientId: 1, eventId: 1 }, { unique: true });
schema.index({ recipientId: 1, at: -1 });
schema.statics.pendingEvent = new mongoose.Schema(event, { _id: false });

module.exports = mongoose.model('Notification', schema);
