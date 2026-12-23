import Campaign from '../models/Campaign.js';
import DailyContent from '../models/DailyContent.js';
import Integration from '../models/Integration.js';
import { AppError } from '../utils/AppError.js';
import { decrypt } from '../utils/crypto.js';
import { validatePdf } from './fileValidation.js';
import { GithubError, blobSha, createGithubClient } from './github.js';
import { getStorage } from './storage.js';
import { recordOutcome } from './publishState.js';

const STALE_CLAIM_MS = 5 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');

export const githubFilePath = (campaign, item) =>
  [campaign.github.folder, `Day-${pad(item.dayNumber)}`, item.github.pdfName].filter(Boolean).join('/');

/**
 * Uploads one day's PDF to GitHub. Safe to call repeatedly:
 *  - the day is claimed atomically (status -> "publishing"), so concurrent clicks cannot both upload;
 *  - an already published day is refused, so a successful upload is never repeated;
 *  - if the file is already on GitHub with identical content (for example an earlier attempt timed out
 *    after GitHub applied it) it is confirmed and recorded rather than committed a second time;
 *  - a network failure or 5xx is recorded as "uncertain", never as "failed", because the write may
 *    have gone through. Retrying an uncertain day first checks GitHub.
 * Returns { item, result: { status, message } }. Throws AppError for problems found before anything is sent.
 */
export async function publishGithub(contentId, userId) {
  const item = await DailyContent.findOne({ _id: contentId, userId });
  if (!item) throw new AppError('Content not found', 404);
  const campaign = await Campaign.findOne({ _id: item.campaignId, userId });
  if (!campaign) throw new AppError('Campaign not found', 404);

  // --- Checks that happen before anything is claimed or sent ---
  const status = item.github.status;
  if (status === 'published') throw new AppError('This PDF is already on GitHub. Nothing was uploaded.', 409);
  const stale = item.github.claimedAt && Date.now() - item.github.claimedAt.getTime() > STALE_CLAIM_MS;
  if (status === 'publishing' && !stale) throw new AppError('An upload for this day is already in progress.', 409);
  if (!item.github.pdfPath) throw new AppError('This day has no PDF yet. Upload one first.', 422);
  const { repo, branch } = campaign.github;
  if (!repo || !branch) throw new AppError('Choose a GitHub repository and branch in this campaign before uploading.', 422);
  const [owner, repoName] = repo.split('/');

  const integration = await Integration.findOne({ userId, provider: 'github' }).select('+accessToken');
  if (!integration || integration.status !== 'connected') throw new AppError('Connect your GitHub account first.', 409);
  const token = decrypt(integration.accessToken);

  // --- Atomic claim: only one request can move this day to "publishing" ---
  const retryCount = status === 'pending' ? item.github.retryCount : item.github.retryCount + 1;
  const filePath = githubFilePath(campaign, item);
  const claim = await DailyContent.findOneAndUpdate(
    { _id: item._id, userId, 'github.status': status },
    { $set: { 'github.status': 'publishing', 'github.claimedAt': new Date(), 'github.error': '', 'github.retryCount': retryCount, 'github.filePath': filePath } },
    { returnDocument: 'after' }
  );
  if (!claim) throw new AppError('This day changed while you were uploading. Refresh and try again.', 409);

  const gh = createGithubClient(token);
  try {
    const buffer = await getStorage().download(item.github.pdfPath);
    const check = validatePdf(buffer, item.github.pdfName || 'solution.pdf');
    if (!check.ok) throw new AppError(`The stored PDF is not usable: ${check.error}`, 422);

    let outcome = null;
    for (let attempt = 0; attempt < 2 && !outcome; attempt += 1) {
      const existing = await gh.getFile(owner, repoName, filePath, branch);
      if (existing && existing.sha === blobSha(buffer)) {
        // Identical file already there: confirm instead of committing again.
        outcome = { commitSha: await gh.latestCommitSha(owner, repoName, filePath, branch), fileUrl: existing.htmlUrl, message: 'The file was already on GitHub with identical content, so no new commit was made.' };
        break;
      }
      try {
        const put = await gh.putFile({
          owner, repo: repoName, path: filePath, branch, content: buffer, sha: existing?.sha,
          message: `${campaign.name}: Day ${pad(item.dayNumber)} solution`,
        });
        outcome = { ...put, message: existing ? 'Updated the existing file on GitHub.' : 'Uploaded to GitHub.' };
      } catch (e) {
        // Someone changed the file between our read and write: re-read once and try again.
        if (!(e instanceof GithubError && e.kind === 'conflict' && attempt === 0)) throw e;
      }
    }
    if (!outcome) throw new GithubError('GitHub kept rejecting the update because the file changed. Try again.', 'conflict');

    const final = await recordOutcome(claim, campaign, 'github', { status: 'published', commitSha: outcome.commitSha, fileUrl: outcome.fileUrl, publishedAt: new Date(), error: '' }, {
      status: 'published', externalUrl: outcome.fileUrl, retryCount,
    });
    return { item: final, result: { status: 'published', message: outcome.message } };
  } catch (e) {
    const uncertain = e instanceof GithubError && e.kind === 'unknown';
    const message = e instanceof AppError || e instanceof GithubError ? e.message : 'Unexpected error while uploading to GitHub';
    if (!(e instanceof AppError || e instanceof GithubError)) console.error(e);
    if (e instanceof GithubError && e.kind === 'unauthorized') {
      await Integration.updateOne({ _id: integration._id }, { $set: { status: 'needs_reconnect' } });
    }
    const error = uncertain
      ? `${message}. The upload may or may not have gone through. Retrying will check GitHub first, so it cannot create a duplicate.`
      : e instanceof GithubError && e.kind === 'unauthorized'
        ? 'GitHub rejected the saved token. Reconnect GitHub on the Integrations page.'
        : message;
    const next = uncertain ? 'uncertain' : 'failed';
    const final = await recordOutcome(claim, campaign, 'github', { status: next, error }, { status: next, error, retryCount });
    return { item: final, result: { status: next, message: error } };
  }
}
