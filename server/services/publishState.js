import DailyContent from '../models/DailyContent.js';
import PublishLog from '../models/PublishLog.js';
import { computeOverall } from '../utils/status.js';

/**
 * Brings overallStatus in line with the two platform statuses. LinkedIn and GitHub can finish at the same moment, so
 * this re-reads and re-checks until the stored value matches the latest state. Whichever finisher runs last sees every
 * earlier write and leaves the correct value, even if an earlier finisher wrote a stale one in between.
 */
export async function syncOverall(id) {
  for (let i = 0; i < 4; i += 1) {
    const doc = await DailyContent.findById(id);
    const want = computeOverall(doc.linkedin.status, doc.github.status);
    if (doc.overallStatus === want) return doc;
    await DailyContent.updateOne({ _id: id, overallStatus: doc.overallStatus }, { $set: { overallStatus: want } });
  }
  return DailyContent.findById(id);
}

/**
 * Shared bookkeeping for both platforms. After a platform's own fields have been written,
 * recompute the day's overall status and append a history entry.
 */
export async function finalize(updated, campaign, platform, log) {
  const final = await syncOverall(updated._id);
  await PublishLog.create({
    userId: updated.userId,
    campaignId: campaign._id,
    contentId: updated._id,
    campaignName: campaign.name,
    dayNumber: updated.dayNumber,
    platform,
    ...log,
  });
  return final;
}

// Writes a platform's outcome fields, clears its in-flight marker, then finalizes.
export async function recordOutcome(item, campaign, platform, patch, log) {
  const set = Object.fromEntries(Object.entries(patch).map(([k, v]) => [`${platform}.${k}`, v]));
  const updated = await DailyContent.findByIdAndUpdate(item._id, { $set: set, $unset: { [`${platform}.claimedAt`]: '' } }, { returnDocument: 'after' });
  return finalize(updated, campaign, platform, log);
}
