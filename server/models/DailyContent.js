import mongoose from 'mongoose';

const STATUSES = ['pending', 'publishing', 'published', 'failed', 'uncertain'];

const platformStatus = { type: String, enum: STATUSES, default: 'pending' };

const dailyContentSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    dayNumber: { type: Number, required: true, min: 1 },
    scheduledDate: { type: Date, required: true },
    linkedin: {
      text: { type: String, default: '', maxlength: 3000 },
      imageUrl: { type: String, default: '' },
      imagePath: { type: String, default: '' }, // storage object key, used to delete replaced files
      status: platformStatus,
      postId: { type: String, default: '' },
      postUrl: { type: String, default: '' },
      publishedAt: Date,
      claimedAt: Date,
      error: { type: String, default: '' },
      retryCount: { type: Number, default: 0 },
    },
    github: {
      pdfUrl: { type: String, default: '' },
      pdfName: { type: String, default: '' },
      pdfPath: { type: String, default: '' },
      claimedAt: Date, // set while a publish is in flight; lets a crashed attempt be recovered
      filePath: { type: String, default: '' },
      status: platformStatus,
      commitSha: { type: String, default: '' },
      fileUrl: { type: String, default: '' },
      publishedAt: Date,
      error: { type: String, default: '' },
      retryCount: { type: Number, default: 0 },
    },
    overallStatus: {
      type: String,
      enum: ['pending', 'partial', 'published', 'failed'],
      default: 'pending',
    },
  },
  { timestamps: true }
);

// One content record per campaign and day.
dailyContentSchema.index({ campaignId: 1, dayNumber: 1 }, { unique: true });
dailyContentSchema.index({ userId: 1, scheduledDate: 1 });

export default mongoose.model('DailyContent', dailyContentSchema);
