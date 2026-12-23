import DailyContent from '../models/DailyContent.js';
import PublishLog from '../models/PublishLog.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { addDays, parseDateOnly } from '../utils/dates.js';

// Scheduled dates are date-only (UTC midnight). The client sends its local calendar date
// as ?date=YYYY-MM-DD so "today" follows the user's timezone, not the server's.
function dayRange(dateStr) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') && !Number.isNaN(Date.parse(dateStr));
  const start = valid ? parseDateOnly(dateStr) : new Date(new Date().setUTCHours(0, 0, 0, 0));
  return { start, end: addDays(start, 1) };
}

export const stats = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const [total, published, failed] = await Promise.all([
    DailyContent.countDocuments({ userId }),
    DailyContent.countDocuments({ userId, overallStatus: 'published' }),
    DailyContent.countDocuments({ userId, overallStatus: { $in: ['failed', 'partial'] } }),
  ]);
  res.json({ total, published, pending: total - published - failed, failed });
});

export const today = asyncHandler(async (req, res) => {
  const { start, end } = dayRange(req.query.date);
  const items = await DailyContent.find({
    userId: req.user._id,
    scheduledDate: { $gte: start, $lt: end },
  })
    .populate('campaignId', 'name publishTime skipDays')
    .sort({ dayNumber: 1 });
  res.json({ items });
});

export const activity = asyncHandler(async (req, res) => {
  const items = await PublishLog.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(10);
  res.json({ items });
});

// Earlier days that are not fully published yet, so a missed day can be caught up. Most recent first.
export const overdue = asyncHandler(async (req, res) => {
  const { start } = dayRange(req.query.date);
  const items = await DailyContent.find({
    userId: req.user._id,
    scheduledDate: { $lt: start },
    overallStatus: { $ne: 'published' },
  })
    .populate('campaignId', 'name publishTime skipDays')
    .sort({ scheduledDate: -1 })
    .limit(20);
  res.json({ items });
});
