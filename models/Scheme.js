const mongoose = require('mongoose');

const types = { scheme: 'Scheme', announcement: 'Announcement' };
const statuses = { draft: 'Draft', published: 'Published', archived: 'Archived' };

// Review dates are calendar days in India. Store the ISO day without a time zone conversion.
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
function validDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function validSource(value) {
  if (['/help', '/#how-it-works', '/vendors'].includes(value)) return true;
  if (!/^https?:\/\//i.test(value) || /[\s\\\x00-\x1f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}

const schemeSchema = new mongoose.Schema({
  type: { type: String, enum: Object.keys(types), required: true },
  title: { type: String, required: true, trim: true, maxlength: 140 },
  summary: { type: String, required: true, trim: true, maxlength: 1200 },
  sourceUrl: { type: String, required: true, trim: true, maxlength: 1024, validate: validSource },
  lastReviewed: { type: String, required: true, validate: validDay },
  status: { type: String, enum: Object.keys(statuses), default: 'draft' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true, optimisticConcurrency: true });

schemeSchema.index({ status: 1, lastReviewed: -1, _id: -1 });
Object.assign(schemeSchema.statics, { types, statuses, today });
module.exports = mongoose.model('Scheme', schemeSchema);
