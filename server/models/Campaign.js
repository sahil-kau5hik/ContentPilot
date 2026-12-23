import mongoose from 'mongoose';

const campaignSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    startDate: { type: Date, required: true },
    durationDays: { type: Number, default: 30, min: 1, max: 365 },
    skipDays: { type: Number, default: 0, min: 0, max: 30 },
    publishTime: { type: String, default: '09:00', match: /^(?:[01]\d|2[0-3]):[0-5]\d$/ },
    github: {
      repo: { type: String, default: '' }, // "owner/name"
      branch: { type: String, default: '' },
      folder: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

export default mongoose.model('Campaign', campaignSchema);
