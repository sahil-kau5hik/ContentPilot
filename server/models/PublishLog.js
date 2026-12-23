import mongoose from 'mongoose';

const publishLogSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    contentId: { type: mongoose.Schema.Types.ObjectId, ref: 'DailyContent', required: true },
    campaignName: { type: String, default: '' },
    dayNumber: { type: Number, required: true },
    platform: { type: String, enum: ['linkedin', 'github'], required: true },
    status: { type: String, enum: ['published', 'failed', 'uncertain'], required: true },
    externalUrl: { type: String, default: '' },
    error: { type: String, default: '' },
    retryCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

publishLogSchema.index({ userId: 1, createdAt: -1 });
publishLogSchema.index({ campaignId: 1, createdAt: -1 });

export default mongoose.model('PublishLog', publishLogSchema);
