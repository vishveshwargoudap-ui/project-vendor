const mongoose = require('mongoose');
const { connect, disconnect, localDemoUri } = require('../config/db');
const { officerCredentials, seedOfficer } = require('./seed-officer');
const seedRecords = require('./seed-records');
const seedStalls = require('./seed-stalls');
const seedSchemes = require('./seed-schemes');

const collections = [
  'sessions', 'logincodes', 'demosms', 'notifications', 'listingreports', 'complaints',
  'applications', 'products', 'municipalrecords', 'vendors', 'schemes', 'users'
];

function validateCommand(env, args) {
  if (env.NODE_ENV !== 'development') throw new Error('Demo commands require NODE_ENV=development.');
  const seed = args.length === 1 && args[0] === 'seed';
  const reset = args.length === 2 && args[0] === 'reset' && args[1] === '--confirm=vendorsetu_demo';
  if (!seed && !reset) {
    throw new Error('Reset clears all VendorSetu demo data. To confirm, use npm run demo:reset -- --confirm=vendorsetu_demo');
  }
  return localDemoUri(env.MONGO_URI);
}

async function main() {
  const args = process.argv.slice(2);
  const uri = validateCommand(process.env, args);
  const credentials = officerCredentials();
  await connect(uri);
  const db = mongoose.connection.db;
  if (db.databaseName !== 'vendorsetu_demo') throw new Error('Refusing a non-demo database.');
  if (args[0] === 'reset') {
    // Leave other collections, indexes and the shared private file store alone.
    for (const name of collections) await db.collection(name).deleteMany({});
    console.log('Cleared VendorSetu demo collections. Private files were left on disk.');
  }
  await seedOfficer(credentials);
  console.log('Fictional records added:', await seedRecords());
  console.log('Fictional stalls added:', await seedStalls());
  console.log('Example entries added:', await seedSchemes());
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.name === 'Error' ? error.message : 'Demo setup failed. Check the local database before retrying.');
    process.exitCode = 1;
  }).finally(disconnect);
}

module.exports = { validateCommand };
