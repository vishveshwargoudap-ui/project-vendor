const mongoose = require('mongoose');

const units = ['kg', '100 g', 'piece', 'dozen', 'bunch', 'pack', 'box', 'pair', 'litre', 'cup', 'glass', 'plate', 'serving', 'string'];
const categories = ['Fruit', 'Vegetables', 'Flowers', 'Prepared food', 'Drinks', 'Clothing', 'Household goods', 'Services', 'Other'];
const productSchema = new mongoose.Schema({
  vendorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Vendor', required: true, immutable: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  category: { type: String, enum: ['', ...categories], default: '' },
  pricePaise: { type: Number, required: true, min: 1, max: 99999999, validate: Number.isSafeInteger },
  unit: { type: String, required: true, enum: units },
  stock: { type: Number, default: null, min: 0, max: 999999, validate: value => value === null || Number.isSafeInteger(value) },
  available: { type: Boolean, required: true },
  visible: { type: Boolean, default: true },
  photo: { type: Buffer, select: false },
  photoKey: { type: String, unique: true, sparse: true },
  photoPublic: { type: Boolean, default: false }
}, { timestamps: true });

productSchema.index({ vendorId: 1, createdAt: -1 });
productSchema.statics.units = units;
productSchema.statics.categories = categories;

// Convert the submitted decimal digits directly, without rounding floating-point rupees.
productSchema.statics.parsePrice = function (price) {
  if (typeof price !== 'string' || !/^\d{1,6}(?:\.\d{1,2})?$/.test(price)) return null;
  const [rupees, fraction = ''] = price.split('.');
  return Number(rupees) * 100 + Number(fraction.padEnd(2, '0')) || null;
};

productSchema.statics.formatPrice = function (paise) {
  return (paise / 100).toLocaleString('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0
  });
};

productSchema.virtual('priceLabel').get(function () {
  return this.constructor.formatPrice(this.pricePaise);
});

module.exports = mongoose.model('Product', productSchema);
