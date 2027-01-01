const mongoose = require('mongoose');
const { wards } = require('./Application').optionsForForm;
const { validCoordinates } = require('../services/location');

const pointSchema = new mongoose.Schema({
  type: { type: String, enum: ['Point'], required: true },
  coordinates: {
    type: [mongoose.Schema.Types.Mixed], default: undefined, required: true,
    validate: { validator: validCoordinates, message: 'Use [longitude, latitude] in degrees.' }
  }
}, { _id: false });

const vendorSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true, unique: true },
  shopName: { type: String, trim: true, maxlength: 100, default: '' },
  landmark: { type: String, trim: true, maxlength: 140, default: '' },
  area: { type: String, enum: ['', ...wards], default: '' },
  hours: { type: String, trim: true, maxlength: 100, default: '' },
  numberHelp: {
    officerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    requestedAt: Date
  },
  showHours: { type: Boolean, default: true },
  showLandmark: { type: Boolean, default: true },
  publicPin: pointSchema,
  pinConfirmedAt: Date,
  publicId: { type: String, unique: true, sparse: true },
  publicationConsentAt: Date,
  published: { type: Boolean, default: false }
}, { timestamps: true });

vendorSchema.index({ publicPin: '2dsphere' });

// Safe to repeat after an interrupted sign-up on a standalone MongoDB server.
vendorSchema.statics.ensureFor = function (ownerId) {
  return this.findOneAndUpdate({ ownerId }, { $setOnInsert: { ownerId, createdAt: new Date(), updatedAt: new Date() } }, {
    upsert: true, returnDocument: 'after', timestamps: false
  });
};

module.exports = mongoose.model('Vendor', vendorSchema);
