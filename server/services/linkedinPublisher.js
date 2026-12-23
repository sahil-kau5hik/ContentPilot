import path from 'node:path';
import Campaign from '../models/Campaign.js';
import DailyContent from '../models/DailyContent.js';
import Integration from '../models/Integration.js';
import { AppError } from '../utils/AppError.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import { validateImage } from './fileValidation.js';
import { LinkedinError, createLinkedinClient, postUrl, refreshAccessToken } from './linkedin.js';
import { finalize, recordOutcome } from './publishState.js';
import { getStorage } from './storage.js';

const STALE_CLAIM_MS = 5 * 60 * 1000;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const UNCERTAIN_HELP =
  'The last attempt to post this day has an unknown result, so it will not be retried automatically (that could create a duplicate). ' +
  'Open your LinkedIn profile, look under Posts, then tell ContentPilot whether the post is there.';

const load = async (contentId, userId) => {
  const item = await DailyContent.findOne({ _id: contentId, userId });
  if (!item) throw new AppError('Content not found', 404);
  const campaign = await Campaign.findOne({ _id: item.campaignId, userId });
  if (!campaign) throw new AppError('Campaign not found', 404);
  return { item, campaign };
};

// Returns a usable access token, refreshing it first when LinkedIn allowed a refresh token and the access token is
// about to expire. Without a refresh token (the normal case) an expired connection must be re-authorised.
async function usableToken(integration) {
  const expiring = integration.expiresAt && integration.expiresAt.getTime() - Date.now() < REFRESH_MARGIN_MS;
  if (!expiring) return decrypt(integration.accessToken);

  if (integration.refreshToken) {
    try {
      const t = await refreshAccessToken(decrypt(integration.refreshToken));
      await Integration.updateOne(
        { _id: integration._id },
        { $set: { accessToken: encrypt(t.accessToken), expiresAt: t.expiresAt, status: 'connected', ...(t.refreshToken ? { refreshToken: encrypt(t.refreshToken) } : {}) } }
      );
      return t.accessToken;
    } catch {
      /* fall through to reconnect */
    }
  }
  await Integration.updateOne({ _id: integration._id }, { $set: { status: 'needs_reconnect' } });
  throw new AppError('Your LinkedIn connection has expired. Reconnect LinkedIn on the Integrations page.', 409);
}

/**
 * Posts one day's text + image to the member's LinkedIn profile.
 *
 * LinkedIn has no idempotency key, and an app with only w_member_social cannot read posts back, so a post whose
 * outcome is unknown can never be verified automatically. Therefore:
 *  - the day is claimed atomically first, so double-clicks cannot post twice;
 *  - failures before the post request (image upload etc.) are safe to retry: no post exists yet;
 *  - if the post request itself ends with an unknown result (timeout, network error, 5xx), the day becomes
 *    "uncertain" and is NOT retried until the user confirms what is on their profile;
 *  - a crashed attempt left "publishing" is treated the same way, as uncertain.
 */
export async function publishLinkedin(contentId, userId) {
  const { item, campaign } = await load(contentId, userId);
  const status = item.linkedin.status;

  if (status === 'published') throw new AppError('This post is already on LinkedIn. Nothing was posted.', 409);
  if (status === 'uncertain') throw new AppError(UNCERTAIN_HELP, 409);
  if (status === 'publishing') {
    const stale = item.linkedin.claimedAt && Date.now() - item.linkedin.claimedAt.getTime() > STALE_CLAIM_MS;
    if (!stale) throw new AppError('A post for this day is already in progress.', 409);
    const error = 'A previous attempt stopped before finishing, so it is not known whether the post reached LinkedIn.';
    const parked = await DailyContent.findOneAndUpdate(
      { _id: item._id, userId, 'linkedin.status': 'publishing' },
      { $set: { 'linkedin.status': 'uncertain', 'linkedin.error': error }, $unset: { 'linkedin.claimedAt': '' } },
      { returnDocument: 'after' }
    );
    if (parked) await finalize(parked, campaign, 'linkedin', { status: 'uncertain', error, retryCount: item.linkedin.retryCount });
    throw new AppError(UNCERTAIN_HELP, 409);
  }

  if (!item.linkedin.text?.trim()) throw new AppError('This day has no LinkedIn text yet.', 422);
  if (!item.linkedin.imagePath) throw new AppError('This day has no image yet. Upload one first.', 422);

  const integration = await Integration.findOne({ userId, provider: 'linkedin' }).select('+accessToken +refreshToken');
  if (!integration || integration.status !== 'connected') throw new AppError('Connect your LinkedIn account first.', 409);
  if (!integration.scopes.includes('w_member_social')) throw new AppError('LinkedIn did not grant permission to post. Reconnect LinkedIn and approve all permissions.', 409);
  const token = await usableToken(integration);

  // Atomic claim: only one request can move this day to "publishing".
  const retryCount = status === 'pending' ? item.linkedin.retryCount : item.linkedin.retryCount + 1;
  const claim = await DailyContent.findOneAndUpdate(
    { _id: item._id, userId, 'linkedin.status': status },
    { $set: { 'linkedin.status': 'publishing', 'linkedin.claimedAt': new Date(), 'linkedin.error': '', 'linkedin.retryCount': retryCount } },
    { returnDocument: 'after' }
  );
  if (!claim) throw new AppError('This day changed while you were posting. Refresh and try again.', 409);

  const li = createLinkedinClient(token);
  let phase = 'upload';
  let posted = null;
  try {
    const buffer = await getStorage().download(item.linkedin.imagePath);
    const check = validateImage(buffer, `image${path.extname(item.linkedin.imagePath)}`);
    if (!check.ok) throw new AppError(`The stored image is not usable: ${check.error}`, 422);

    const author = `urn:li:person:${integration.accountId}`;
    const { uploadUrl, imageUrn } = await li.initializeImageUpload(author);
    await li.uploadImageBytes(uploadUrl, buffer);
    phase = 'post'; // from here on, a lost response could mean the post exists
    posted = await li.createImagePost({
      authorUrn: author,
      text: item.linkedin.text,
      imageUrn,
      altText: `${campaign.name}, day ${item.dayNumber}`.slice(0, 120),
    });
  } catch (e) {
    const known = e instanceof LinkedinError || e instanceof AppError;
    if (!known) console.error(e);
    const uncertain = e instanceof LinkedinError && e.kind === 'unknown' && phase === 'post';
    let error = known ? e.message : 'Unexpected error while posting to LinkedIn';
    if (e instanceof LinkedinError && e.kind === 'unauthorized') {
      await Integration.updateOne({ _id: integration._id }, { $set: { status: 'needs_reconnect' } });
      error = 'LinkedIn rejected the saved connection. Reconnect LinkedIn on the Integrations page.';
    } else if (e instanceof LinkedinError && e.kind === 'forbidden') {
      error = `${e.message}. Check that "Share on LinkedIn" is added to your LinkedIn app, then reconnect.`;
    } else if (uncertain) {
      error = `${e.message}. The post may or may not be on LinkedIn. It will not be retried automatically: check your profile, then confirm the result here.`;
    } else if (e instanceof LinkedinError && e.kind === 'unknown') {
      error = `${e.message}. No post was created, so it is safe to retry.`;
    }
    const next = uncertain ? 'uncertain' : 'failed';
    const final = await recordOutcome(claim, campaign, 'linkedin', { status: next, error }, { status: next, error, retryCount });
    return { item: final, result: { status: next, message: error } };
  }

  // The post exists. Everything below only records that fact.
  const urn = posted.postUrn;
  const url = urn ? postUrl(urn) : '';
  const final = await recordOutcome(claim, campaign, 'linkedin', { status: 'published', postId: urn, postUrl: url, publishedAt: new Date(), error: '' }, {
    status: 'published', externalUrl: url, retryCount,
  });
  return { item: final, result: { status: 'published', message: urn ? 'Posted to LinkedIn.' : 'Posted to LinkedIn, but LinkedIn did not return a post ID, so there is no link to save.' } };
}

/**
 * The user's answer after checking their profile for an uncertain day.
 *   posted      -> recorded as published (optionally with the post's URL); nothing is sent to LinkedIn
 *   not_posted  -> recorded as failed so it can be retried
 */
export async function resolveLinkedin(contentId, userId, { outcome, postUrl: providedUrl }) {
  const { item, campaign } = await load(contentId, userId);
  const published = outcome === 'posted';
  const set = published
    ? { 'linkedin.status': 'published', 'linkedin.publishedAt': new Date(), 'linkedin.error': '', 'linkedin.postUrl': providedUrl || '', 'linkedin.postId': providedUrl?.match(/urn:li:(?:share|ugcPost|activity):\d+/)?.[0] || '' }
    : { 'linkedin.status': 'failed', 'linkedin.error': 'You confirmed this post is not on LinkedIn. It can be retried.' };

  const updated = await DailyContent.findOneAndUpdate(
    { _id: item._id, userId, 'linkedin.status': 'uncertain' },
    { $set: set, $unset: { 'linkedin.claimedAt': '' } },
    { returnDocument: 'after' }
  );
  if (!updated) throw new AppError('This day is not waiting for confirmation.', 409);

  const final = await finalize(updated, campaign, 'linkedin', {
    status: published ? 'published' : 'failed',
    externalUrl: published ? providedUrl || '' : '',
    error: published ? '' : set['linkedin.error'],
    retryCount: item.linkedin.retryCount,
  });
  return { item: final, result: { status: published ? 'published' : 'failed', message: published ? 'Recorded as posted.' : 'Recorded as not posted. You can retry it.' } };
}
