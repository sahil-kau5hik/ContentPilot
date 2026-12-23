import { AppError } from '../utils/AppError.js';
import { getReadiness } from './readiness.js';
import { publishGithub } from './githubPublisher.js';
import { publishLinkedin } from './linkedinPublisher.js';
import { syncOverall } from './publishState.js';
import DailyContent from '../models/DailyContent.js';

// How each non-runnable readiness action is reported.
const SKIP = {
  done: ['skipped', 'Already published, so nothing was sent'],
  wait: ['blocked', 'An attempt is already in progress'],
};

/**
 * One click, two independent publishes, run one after the other (LinkedIn first). Each platform stands on its own: one
 * failing, being blocked, being skipped or hitting an unexpected error never stops or undoes the other. They are not run
 * at the same instant on purpose: a once-a-day click gains nothing from it, and it would have two writers updating the
 * same day record at once. Platforms that are already published are skipped (never re-sent), a LinkedIn post
 * with an unknown result is left alone until the user confirms it, and every send goes through the publishers'
 * atomic claims, so even overlapping requests cannot post or upload twice.
 *
 * Per-platform status: published | failed | uncertain | skipped | blocked | not_attempted | error
 */
export async function publishDay(contentId, userId) {
  const ready = await getReadiness(contentId, userId);

  const attempt = async (platform, publisher) => {
    const r = ready[platform];
    if (r.action === 'publish' || r.action === 'retry') {
      try {
        const { result } = await publisher(contentId, userId);
        return { status: result.status, message: result.message };
      } catch (e) {
        if (e instanceof AppError) return { status: 'not_attempted', message: e.message }; // a precondition changed since the check
        // Never let one platform's unexpected error hide the other platform's result, or the fact that something may
        // already have been sent. The day's real state is on the record; the user is told to look there.
        console.error(`Unexpected error publishing to ${platform}:`, e);
        return { status: 'error', message: 'An unexpected server error interrupted this step, so its result is not certain. Refresh to see the current status before trying again.' };
      }
    }
    if (r.action === 'confirm') return { status: 'blocked', message: r.message };
    if (r.action === 'blocked') return { status: 'not_attempted', message: r.message };
    const [status, message] = SKIP[r.action];
    return { status, message };
  };

  const linkedin = await attempt('linkedin', publishLinkedin);
  const github = await attempt('github', publishGithub);
  await syncOverall(contentId);
  const item = await DailyContent.findById(contentId);
  return { item, results: { linkedin, github }, overallStatus: item.overallStatus };
}
