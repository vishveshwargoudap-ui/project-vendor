const mongoose = require('mongoose');
const MunicipalRecord = require('../models/MunicipalRecord');

const enabled = () => ['development', 'test'].includes(process.env.NODE_ENV);

// Never register the mock collection in production. Only the local CLI and
// tests read these messages. No route exposes the outbox.
function outbox() {
  if (!enabled()) throw new Error('Demo SMS is disabled.');
  return mongoose.models.DemoSms || mongoose.model('DemoSms', new mongoose.Schema({
    _id: String,
    mobile: String,
    code: String,
    expiresAt: { type: Date, expires: 0 }
  }, { versionKey: false }));
}

async function send(record, code) {
  const { requestId, expiresAt } = record.challenge;
  await outbox().create({ _id: requestId, mobile: record.mobile, code, expiresAt });
}

async function messages() {
  const Sms = outbox();
  // TTL cleanup runs periodically. Hide replaced, exhausted and used codes immediately.
  const active = await MunicipalRecord.distinct('challenge.requestId', {
    ownerId: null, 'challenge.expiresAt': { $gt: new Date() }, 'challenge.remaining': { $gt: 0 }
  });
  return Sms.find({ _id: { $in: active }, expiresAt: { $gt: new Date() } })
    .select('mobile code expiresAt -_id').sort({ expiresAt: -1 }).lean();
}

module.exports = { enabled, send, messages };
