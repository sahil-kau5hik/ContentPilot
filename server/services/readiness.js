import Campaign from '../models/Campaign.js';
import DailyContent from '../models/DailyContent.js';
import Integration from '../models/Integration.js';
import { AppError } from '../utils/AppError.js';

const STALE_CLAIM_MS = 5 * 60 * 1000;
const daysLeft = (d) => Math.ceil((d.getTime() - Date.now()) / 86_400_000);

/**
 * What would happen if this day were published right now, per platform. Read-only: it sends nothing and changes nothing.
 * The publishers re-check everything themselves at publish time; this exists so the UI can show a checklist first.
 *
 * action:
 *   done     already published, nothing to do
 *   publish  will be sent (first attempt)
 *   retry    will be sent again (previous attempt failed, or for GitHub: was uncertain and will be verified first)
 *   confirm  LinkedIn result unknown: the user must say whether the post exists
 *   wait     an attempt is in progress
 *   blocked  cannot be sent yet; `message` says why
 */
export async function getReadiness(contentId, userId) {
  const item = await DailyContent.findOne({ _id: contentId, userId });
  if (!item) throw new AppError('Content not found', 404);
  const campaign = await Campaign.findOne({ _id: item.campaignId, userId });
  if (!campaign) throw new AppError('Campaign not found', 404);
  const rows = await Integration.find({ userId }).select('+refreshToken');
  const conn = Object.fromEntries(rows.map((r) => [r.provider, r]));

  const connection = (provider, name, extra = () => true) => {
    const c = conn[provider];
    if (!c) return { label: `${name} connected`, ok: false, detail: 'Not connected' };
    const expired = c.expiresAt && c.expiresAt.getTime() <= Date.now() && !c.refreshToken;
    if (c.status !== 'connected' || expired) return { label: `${name} connected`, ok: false, detail: 'Connection expired or revoked. Reconnect' };
    if (!extra(c)) return { label: `${name} connected`, ok: false, detail: 'Posting permission was not granted. Reconnect' };
    return { label: `${name} connected`, ok: true, detail: c.expiresAt ? `Expires in ${daysLeft(c.expiresAt)} days` : '' };
  };

  const decide = (state, claimedAt, checks, { uncertainNeedsUser }) => {
    if (state === 'published') return { action: 'done', message: 'Already published' };
    const stale = claimedAt && Date.now() - claimedAt.getTime() > STALE_CLAIM_MS;
    if (state === 'publishing' && !stale) return { action: 'wait', message: 'An attempt is in progress' };
    if (uncertainNeedsUser && (state === 'uncertain' || (state === 'publishing' && stale))) {
      return { action: 'confirm', message: 'Result unknown. Check your LinkedIn profile and confirm whether the post is there' };
    }
    const bad = checks.find((c) => !c.ok);
    if (bad) return { action: 'blocked', message: `${bad.label}: ${bad.detail}` };
    return { action: state === 'pending' ? 'publish' : 'retry', message: state === 'pending' ? 'Ready' : 'Will retry' };
  };

  const liChecks = [
    { label: 'Post text', ok: !!item.linkedin.text?.trim(), detail: 'Missing' },
    { label: 'Image', ok: !!item.linkedin.imagePath, detail: 'Missing' },
    connection('linkedin', 'LinkedIn', (c) => c.scopes.includes('w_member_social')),
  ];
  const ghChecks = [
    { label: 'PDF', ok: !!item.github.pdfPath, detail: 'Missing' },
    { label: 'Repository and branch', ok: !!(campaign.github.repo && campaign.github.branch), detail: 'Not set on the campaign' },
    connection('github', 'GitHub'),
  ];

  return {
    item,
    campaign,
    linkedin: { ...decide(item.linkedin.status, item.linkedin.claimedAt, liChecks, { uncertainNeedsUser: true }), checks: liChecks },
    github: { ...decide(item.github.status, item.github.claimedAt, ghChecks, { uncertainNeedsUser: false }), checks: ghChecks },
  };
}
