import PublishLog from '../models/PublishLog.js';
import Campaign from '../models/Campaign.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Newest first, filterable, paginated. Always scoped to the signed-in user.
async function listHistory(req, res, campaignId) {
  const { platform, status } = req.query;
  const limit = Math.min(Number(req.query.limit) || 25, 100);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const filter = { userId: req.user._id };
  const cid = campaignId || req.query.campaign;
  if (cid) filter.campaignId = cid;
  if (platform) filter.platform = platform;
  if (status) filter.status = status;

  const [items, total] = await Promise.all([
    PublishLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    PublishLog.countDocuments(filter),
  ]);
  res.json({ items, total, page, pages: Math.max(Math.ceil(total / limit), 1) });
}

export const history = asyncHandler((req, res) => listHistory(req, res));

export const campaignHistory = asyncHandler(async (req, res) => {
  const owned = await Campaign.exists({ _id: req.params.id, userId: req.user._id });
  if (!owned) throw new AppError('Campaign not found', 404);
  return listHistory(req, res, req.params.id);
});
