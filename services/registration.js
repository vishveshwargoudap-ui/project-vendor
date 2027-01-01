const { randomBytes } = require('node:crypto');
const MunicipalRecord = require('../models/MunicipalRecord');

const term = 365 * 24 * 60 * 60 * 1000;
const nextExpiry = start => new Date(start.getTime() + term);
const expiry = record => record.expiresAt ||
  nextExpiry(record.renewedAt || record.registeredAt || record.linkedAt || record.createdAt);
const status = (expiresAt, state = 'active') => {
  if (expiresAt.getTime() <= Date.now()) return 'Expired';
  return state === 'active' ? 'Active' : 'Inactive';
};
// Linked records created before expiry was stored use the same 365-day
// term as their printable ID. A missing registration is never eligible.
const activeFilter = {
  $or: [{ status: 'active' }, { status: { $exists: false }, linkedAt: { $type: 'date' } }],
  $expr: { $gt: [
    { $ifNull: ['$expiresAt', { $add: [{ $ifNull: ['$renewedAt', '$registeredAt', '$linkedAt'] }, term] }] },
    '$$NOW'
  ] }
};
const date = value => value.toLocaleString('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata'
}) + ' IST';

// Old registrations have no token or expiry. Initialize only the missing
// fields, without replacing a concurrent renewal or an already printed token.
async function forPrinting(ownerId) {
  const record = await MunicipalRecord.findOne({ ownerId }).select('+verificationToken');
  if (!record || (record.verificationToken && record.expiresAt)) return record;
  return MunicipalRecord.findOneAndUpdate({ _id: record._id, ownerId }, [{
    $set: {
      verificationToken: { $ifNull: ['$verificationToken', randomBytes(24).toString('base64url')] },
      expiresAt: { $ifNull: ['$expiresAt', expiry(record)] }
    }
  }], { updatePipeline: true, returnDocument: 'after', timestamps: false }).select('+verificationToken');
}

module.exports = { nextExpiry, expiry, status, activeFilter, date, forPrinting };
