const { connect, disconnect } = require('../config/db');
const Scheme = require('../models/Scheme');

const examples = [
  {
    _id: '00000000000000000000db01', type: 'scheme', title: 'Vendor registration walkthrough',
    summary: 'Practise preparing a sample application, selecting a ward and following the review process in VendorSetu.',
    sourceUrl: '/#how-it-works'
  },
  {
    _id: '00000000000000000000db02', type: 'announcement', title: 'Stall listing workshop',
    summary: 'In this fictional workshop, vendors explore the sample directory and practise displaying products, prices and opening hours.',
    sourceUrl: '/vendors'
  }
];

async function seedSchemes() {
  if (!['development', 'test'].includes(process.env.NODE_ENV)) throw new Error('Demo entries are disabled.');
  await Scheme.init();
  let added = 0;
  for (const { _id, ...item } of examples) {
    const result = await Scheme.updateOne({ _id }, {
      $setOnInsert: { ...item, lastReviewed: Scheme.today(), status: 'published', __v: 0, createdAt: new Date(), updatedAt: new Date() }
    }, { upsert: true, timestamps: false, runValidators: true });
    added += result.upsertedCount;
  }
  return added;
}

async function main() {
  if (process.env.NODE_ENV !== 'development') throw new Error('Scheme seeding requires development mode.');
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  console.log('Example entries added:', await seedSchemes());
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.name === 'Error' ? error.message : 'Could not add demo entries.');
    process.exitCode = 1;
  }).finally(disconnect);
}

module.exports = seedSchemes;
