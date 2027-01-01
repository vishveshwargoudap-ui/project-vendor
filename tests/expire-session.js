const assert = require('node:assert/strict');

// Exercise connect-mongo's expiry check without waiting for the TTL sweep.
module.exports = async function expireSession(db, userId) {
  const sessions = db.collection('sessions');
  const rows = await sessions.find().toArray();
  const matches = rows.filter(row => JSON.parse(row.session).userId === userId);
  assert.equal(matches.length, 1, 'Expected exactly one session for the test account');
  const expired = await sessions.updateOne({ _id: matches[0]._id }, { $set: { expires: new Date(0) } });
  assert.equal(expired.modifiedCount, 1);
};
