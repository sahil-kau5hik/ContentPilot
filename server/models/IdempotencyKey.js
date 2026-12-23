import mongoose from 'mongoose';

// Remembers the result of a publish request so a client that retries after a timeout gets the original answer
// instead of publishing again. Entries expire after 24 hours.
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  key: { type: String, required: true, maxlength: 128 },
  contentId: { type: mongoose.Schema.Types.ObjectId, required: true },
  state: { type: String, enum: ['processing', 'done'], default: 'processing' },
  startedAt: { type: Date, default: Date.now },
  response: { type: mongoose.Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now },
});

schema.index({ userId: 1, key: 1 }, { unique: true });

export const KEY_TTL_MS = 24 * 60 * 60 * 1000;

// Housekeeping only: MongoDB deletes old keys in the background. Correctness does not depend on it, because the
// publish handler also ignores keys older than KEY_TTL_MS. (The test database does not implement TTL indexes.)
if (process.env.NODE_ENV !== 'test') schema.index({ createdAt: 1 }, { expireAfterSeconds: KEY_TTL_MS / 1000 });

export default mongoose.model('IdempotencyKey', schema);
