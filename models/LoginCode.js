const mongoose = require('mongoose');

// One active challenge per account. Expiration is checked on every verification
// because MongoDB's TTL cleanup can run after the deadline.
const loginCodeSchema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  requestId: { type: String, required: true },
  email: { type: String, required: true },
  verifier: { type: String, required: true, select: false },
  remaining: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  demoCode: { type: String, select: false }
}, { versionKey: false });

module.exports = mongoose.model('LoginCode', loginCodeSchema);
