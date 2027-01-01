const { connect, disconnect } = require('../config/db');
const MunicipalRecord = require('../models/MunicipalRecord');
const records = require('../data/sample-records');

async function seedRecords() {
  await MunicipalRecord.init();
  const result = await MunicipalRecord.bulkWrite(records.map(record => ({
    updateOne: {
      filter: { reference: record.reference }, update: { $setOnInsert: record },
      upsert: true, timestamps: false
    }
  })));
  return result.upsertedCount;
}

async function main() {
  if (process.env.NODE_ENV !== 'development') throw new Error('Record seeding requires development mode.');
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  console.log('Fictional records added:', await seedRecords());
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.name === 'Error' ? error.message : 'Could not seed demo records.');
    process.exitCode = 1;
  }).finally(disconnect);
}

module.exports = seedRecords;
