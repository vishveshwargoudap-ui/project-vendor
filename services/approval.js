const { randomBytes } = require('node:crypto');
const Application = require('../models/Application');
const MunicipalRecord = require('../models/MunicipalRecord');
const { nextExpiry, expiry } = require('./registration');
const notifications = require('./notifications');

async function applyToRecord(application) {
  const { _id, ownerId, recordId, type, trade, ward, shopName, location, approval } = application;
  const details = { trade, ward, shopName, location };
  if (type === 'registration') {
    try {
      return await MunicipalRecord.create({
        ...details, ownerId, mobile: application.personal.mobile,
        reference: 'REG-' + randomBytes(6).toString('hex').toUpperCase(),
        registeredAt: approval.at, linkedAt: approval.at, expiresAt: nextExpiry(approval.at),
        appliedApplicationIds: [_id]
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      // Never take over a record that merely matches the applicant's mobile.
      return MunicipalRecord.findOne({ ownerId, appliedApplicationIds: _id });
    }
  }
  if (!recordId || !['renewal', 'correction'].includes(type)) return null;
  const target = { _id: recordId, ownerId };
  if (type === 'renewal') {
    const current = await MunicipalRecord.findOne(target);
    if (!current) return null;
    details.expiresAt = nextExpiry(new Date(Math.max(expiry(current), approval.at)));
  }
  const dateField = type === 'renewal' ? 'renewedAt' : 'correctedAt';
  const updated = await MunicipalRecord.findOneAndUpdate(
    { ...target, appliedApplicationIds: { $ne: _id } },
    { $set: { ...details, [dateField]: approval.at }, $addToSet: { appliedApplicationIds: _id } },
    { returnDocument: 'after', runValidators: true }
  );
  // A delayed retry must not overwrite a newer correction or renewal.
  return updated || MunicipalRecord.findOne({ ...target, appliedApplicationIds: _id });
}

// Standalone MongoDB has no multi-document transactions. Reserve the decision
// first, then resume this step safely if the process stops between writes.
module.exports = async function finishApproval(application) {
  const record = await applyToRecord(application);
  const reserved = { _id: application._id, status: 'approving', __v: application.__v };
  if (!record) {
    await Application.updateOne(reserved, {
      $set: { status: 'pending' }, $unset: { approval: 1 }, $inc: { __v: 1 }
    });
    return false;
  }
  const notice = notifications.applicationDecision(application, application.approval);
  const result = await Application.updateOne(reserved, {
    $set: { status: 'approved', recordId: record._id, registrationNumber: record.reference },
    $push: { history: application.approval.toObject(), pendingNotices: notice },
    $unset: { approval: 1 }, $inc: { __v: 1 }
  });
  if (result.matchedCount) await notifications.send(Application, application._id, notice);
  return true;
};
