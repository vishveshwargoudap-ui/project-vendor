const mongoose = require('mongoose');

const challengeSchema = new mongoose.Schema({
  requestId: { type: String, required: true },
  requesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  verifier: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  remaining: { type: Number, required: true }
}, { _id: false });

const recordSchema = new mongoose.Schema({
  reference: { type: String, required: true, immutable: true, unique: true },
  mobile: { type: String, required: true, match: /^[6-9]\d{9}$/, unique: true },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, sparse: true },
  linkedAt: Date,
  shopName: String,
  trade: String,
  ward: String,
  location: String,
  registeredAt: Date,
  renewedAt: Date,
  correctedAt: Date,
  expiresAt: Date,
  status: { type: String, enum: ['active', 'pending', 'suspended', 'revoked', 'expired'], default: 'active' },
  verificationToken: { type: String, unique: true, sparse: true, select: false },
  appliedApplicationIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Application' }],
  challenge: { type: challengeSchema, select: false }
}, { timestamps: true });

recordSchema.index({ 'challenge.requestId': 1 }, { sparse: true });

module.exports = mongoose.model('MunicipalRecord', recordSchema);
