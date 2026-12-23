import mongoose from 'mongoose';

const integrationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    provider: { type: String, enum: ['github', 'linkedin'], required: true },
    // Tokens are stored encrypted (see utils/crypto.js) and never leave the server.
    accessToken: { type: String, required: true, select: false },
    refreshToken: { type: String, default: '', select: false },
    expiresAt: Date,
    scopes: [String],
    accountId: { type: String, default: '' },
    accountName: { type: String, default: '' },
    status: { type: String, enum: ['connected', 'needs_reconnect'], default: 'connected' },
    connectedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

integrationSchema.index({ userId: 1, provider: 1 }, { unique: true });

export default mongoose.model('Integration', integrationSchema);
