const { connect, disconnect } = require('../config/db');
const { emailAddress } = require('../config/credentials');
const Application = require('../models/Application');
const User = require('../models/User');

async function assign() {
  const reference = process.argv[2];
  const email = emailAddress(process.argv[3]);
  if (process.env.NODE_ENV !== 'development' || !/^VS-[0-9A-F]{16}$/.test(reference) || !email) {
    throw new Error('Use development mode and supply the application reference and officer email.');
  }
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  const officer = await User.findOne({ email, role: 'officer' }).select('_id');
  if (!officer) throw new Error('Officer account not found.');
  const result = await Application.updateOne(
    { reference, status: 'pending' },
    { $addToSet: { reviewerIds: officer._id } }
  );
  if (!result.matchedCount) throw new Error('Pending application not found.');
  console.log('Reviewer assigned.');
}

assign().catch(error => {
  console.error(error.name === 'Error' ? error.message : 'Could not assign the reviewer.');
  process.exitCode = 1;
}).finally(disconnect);
