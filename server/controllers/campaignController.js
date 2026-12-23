import Campaign from '../models/Campaign.js';
import DailyContent from '../models/DailyContent.js';
import PublishLog from '../models/PublishLog.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { addDays, parseDateOnly } from '../utils/dates.js';

const owned = async (req) => {
  const campaign = await Campaign.findOne({ _id: req.params.id, userId: req.user._id });
  if (!campaign) throw new AppError('Campaign not found', 404);
  return campaign;
};

// Keep GitHub folder paths relative and free of traversal segments.
const cleanFolder = (folder = '') =>
  folder
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .join('/');

const pickGithub = (g = {}) => ({
  repo: (g.repo || '').trim(),
  branch: (g.branch || '').trim(),
  folder: cleanFolder(g.folder),
});

export const createCampaign = asyncHandler(async (req, res) => {
  const { name, description, startDate, durationDays = 30, skipDays = 0, publishTime = '09:00', github } = req.body;
  const campaign = await Campaign.create({
    userId: req.user._id,
    name,
    description,
    startDate: parseDateOnly(startDate),
    durationDays,
    skipDays,
    publishTime,
    github: pickGithub(github),
  });

  const step = campaign.skipDays + 1;
  const days = Array.from({ length: durationDays }, (_, i) => ({
    campaignId: campaign._id,
    userId: req.user._id,
    dayNumber: i + 1,
    scheduledDate: addDays(campaign.startDate, i * step),
  }));
  try {
    await DailyContent.insertMany(days);
  } catch (err) {
    // No multi-document transaction on standalone MongoDB, so clean up by hand.
    await DailyContent.deleteMany({ campaignId: campaign._id });
    await campaign.deleteOne();
    throw err;
  }
  res.status(201).json({ campaign });
});

export const listCampaigns = asyncHandler(async (req, res) => {
  const campaigns = await Campaign.find({ userId: req.user._id }).sort({ createdAt: -1 });
  const withCounts = await Promise.all(
    campaigns.map(async (c) => {
      const [total, published, failed] = await Promise.all([
        DailyContent.countDocuments({ campaignId: c._id }),
        DailyContent.countDocuments({ campaignId: c._id, overallStatus: 'published' }),
        DailyContent.countDocuments({ campaignId: c._id, overallStatus: { $in: ['failed', 'partial'] } }),
      ]);
      return { ...c.toObject(), counts: { total, published, failed, pending: total - published - failed } };
    })
  );
  res.json({ campaigns: withCounts });
});

export const getCampaign = asyncHandler(async (req, res) => {
  res.json({ campaign: await owned(req) });
});

export const updateCampaign = asyncHandler(async (req, res) => {
  const campaign = await owned(req);
  const { name, description, startDate, skipDays, publishTime, github } = req.body;

  if (name !== undefined) campaign.name = name;
  if (description !== undefined) campaign.description = description;
  if (publishTime !== undefined) campaign.publishTime = publishTime;
  if (github !== undefined) campaign.github = pickGithub({ ...campaign.github.toObject(), ...github });

  let reschedule = false;
  if (startDate !== undefined) {
    const next = parseDateOnly(startDate);
    if (next.getTime() !== campaign.startDate.getTime()) {
      campaign.startDate = next;
      reschedule = true;
    }
  }
  if (skipDays !== undefined && skipDays !== campaign.skipDays) {
    campaign.skipDays = skipDays;
    reschedule = true;
  }
  await campaign.save();

  // Days already published keep their date; everything else follows the new start date / cadence.
  if (reschedule) {
    const step = (campaign.skipDays || 0) + 1;
    const days = await DailyContent.find({ campaignId: campaign._id, overallStatus: { $ne: 'published' } }, 'dayNumber');
    if (days.length) {
      await DailyContent.bulkWrite(
        days.map((d) => ({
          updateOne: { filter: { _id: d._id }, update: { $set: { scheduledDate: addDays(campaign.startDate, (d.dayNumber - 1) * step) } } },
        }))
      );
    }
  }
  res.json({ campaign });
});

export const deleteCampaign = asyncHandler(async (req, res) => {
  const campaign = await owned(req);
  await Promise.all([
    DailyContent.deleteMany({ campaignId: campaign._id }),
    PublishLog.deleteMany({ campaignId: campaign._id }),
  ]);
  await campaign.deleteOne();
  res.json({ ok: true });
});

export const listCampaignContent = asyncHandler(async (req, res) => {
  const campaign = await owned(req);
  const items = await DailyContent.find({ campaignId: campaign._id }).sort({ dayNumber: 1 });
  res.json({ items });
});
