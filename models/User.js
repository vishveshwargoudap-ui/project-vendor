const mongoose = require('mongoose');
const { emailAddress } = require('../config/credentials');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  mobile: { type: String, required() { return this.role === 'vendor'; }, match: /^[6-9]\d{9}$/, unique: true, sparse: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['vendor', 'officer'], default: 'vendor', immutable: true }
}, { timestamps: true });

userSchema.statics.demoOfficer = function () {
  const email = process.env.NODE_ENV === 'development' && emailAddress(process.env.OFFICER_EMAIL);
  return email ? this.findOne({ email, role: 'officer' }).select('_id').lean() : null;
};

module.exports = mongoose.model('User', userSchema);
