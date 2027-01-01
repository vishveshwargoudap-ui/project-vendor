const { randomUUID } = require('node:crypto');
const { connect, disconnect } = require('../config/db');
const Vendor = require('../models/Vendor');
const MunicipalRecord = require('../models/MunicipalRecord');
const Product = require('../models/Product');
const samples = require('../data/sample-stalls');
const { nextExpiry } = require('../services/registration');

// The CLI is development-only. Tests use this same function on an isolated database.
async function seedStalls() {
  if (!['development', 'test'].includes(process.env.NODE_ENV)) throw new Error('Demo stalls are disabled.');
  await Promise.all([Vendor.init(), Product.init(), MunicipalRecord.init()]);
  const now = new Date();
  let added = 0;
  for (const sample of samples) {
    const { ownerId, reference, mobile, hours, area, landmark, category } = sample;
    const result = await Vendor.updateOne({ ownerId }, { $setOnInsert: {
      shopName: sample.name, hours, area, landmark, publicId: randomUUID(),
      published: true, publicationConsentAt: now
    } }, { upsert: true, timestamps: false });
    added += result.upsertedCount;
    // Add fictional pins to older fixtures too. Never replace an existing pin.
    await Vendor.updateOne({ ownerId, publicPin: { $exists: false }, pinConfirmedAt: { $exists: false } },
      { $set: { publicPin: { type: 'Point', coordinates: sample.coordinates }, pinConfirmedAt: now } },
      { runValidators: true, timestamps: false });
    const vendor = await Vendor.findOne({ ownerId }).select('_id');
    for (const item of sample.products) {
      await Product.updateOne({ vendorId: vendor._id, name: item.name }, { $setOnInsert: {
        category, pricePaise: item.paise, unit: item.unit, available: true, stock: 20
      } }, { upsert: true, timestamps: false });
    }
    // Never reactivate an expired record or republish a shop on a repeated seed.
    await MunicipalRecord.updateOne({ ownerId, reference }, { $setOnInsert: {
      mobile, linkedAt: now, registeredAt: now, expiresAt: nextExpiry(now), status: 'active'
    } }, { upsert: true, timestamps: false });
  }
  return added;
}

async function main() {
  if (process.env.NODE_ENV !== 'development') throw new Error('Stall seeding requires development mode.');
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  console.log('Fictional stalls added:', await seedStalls());
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.name === 'Error' ? error.message : 'Could not seed demo stalls.');
    process.exitCode = 1;
  }).finally(disconnect);
}

module.exports = seedStalls;
