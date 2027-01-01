const bcrypt = require('bcryptjs');
const { connect, disconnect } = require('../config/db');
const { emailAddress, validPassword } = require('../config/credentials');
const User = require('../models/User');

function officerCredentials() {
  const email = emailAddress(process.env.OFFICER_EMAIL);
  const password = process.env.OFFICER_PASSWORD;
  if (process.env.NODE_ENV !== 'development' || !email || !validPassword(password, 'officer')) {
    throw new Error('Check NODE_ENV=development, OFFICER_EMAIL and OFFICER_PASSWORD in .env.');
  }
  return { email, password };
}

async function seedOfficer({ email, password }) {
  await User.init();
  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== 'officer') throw new Error('That email already belongs to a vendor.');
    console.log('Officer already exists. No changes made.');
    return;
  }
  await User.create({ name: 'Demo officer', role: 'officer', email, passwordHash: await bcrypt.hash(password, 12) });
  console.log('Demo officer created.');
}

async function main() {
  const credentials = officerCredentials();
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  await seedOfficer(credentials);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.name === 'Error' ? error.message : 'Could not create the demo officer.');
    process.exitCode = 1;
  }).finally(disconnect);
}

module.exports = { officerCredentials, seedOfficer };
