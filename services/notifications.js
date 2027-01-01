const Notification = require('../models/Notification');
const Application = require('../models/Application');
const Complaint = require('../models/Complaint');

function applicationDecision(application, event) {
  const subject = { registration: 'Application', correction: 'Correction', renewal: 'Renewal' }[application.type] || 'Application';
  const title = event.status === 'changes_requested'
    ? 'Changes requested for your ' + subject.toLowerCase()
    : subject + ' ' + event.status;
  return {
    recipientId: application.ownerId, eventId: 'decision:' + application._id + ':' + application.__v,
    title, reference: application.reference, at: event.at, href: '/applications/' + application.reference
  };
}

function supportReply(item, reply) {
  const fromOfficer = reply.role === 'officer';
  const recipientId = fromOfficer ? item.ownerId : item.officerId;
  if (!recipientId) return null;
  return {
    recipientId, eventId: 'reply:' + item._id + ':' + item.__v, at: reply.at,
    title: reply.resolution ? 'Complaint resolved' : fromOfficer ? 'New support reply' : 'Vendor replied to a complaint',
    reference: item.reference, href: (fromOfficer ? '' : '/admin') + '/complaints/' + item.reference
  };
}

// On standalone MongoDB the pending notice is committed with the decision or reply.
// If the process stops between writes, reopening the inbox safely finishes delivery.
async function deliver(Source, id, event) {
  const { recipientId, eventId } = event;
  await Notification.updateOne({ recipientId, eventId }, { $setOnInsert: event }, { upsert: true, runValidators: true });
  await Source.updateOne({ _id: id }, { $pull: { pendingNotices: { eventId } } }, { timestamps: false });
}

async function send(Source, id, event) {
  try {
    await deliver(Source, id, event);
  } catch (error) {
    console.error('Notification delivery deferred:', error.name);
  }
}

async function recover(recipientId) {
  for (const Source of [Application, Complaint]) {
    const rows = await Source.find({ 'pendingNotices.recipientId': recipientId }).select('_id pendingNotices').lean();
    for (const row of rows) {
      for (const event of row.pendingNotices) {
        if (event.recipientId.equals(recipientId)) await deliver(Source, row._id, event);
      }
    }
  }
}

async function unread(recipientId) {
  await recover(recipientId);
  return Notification.countDocuments({ recipientId, readAt: null });
}

module.exports = { applicationDecision, supportReply, send, recover, unread };
