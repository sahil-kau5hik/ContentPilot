import jwt from 'jsonwebtoken';
import Integration from '../models/Integration.js';
import { env } from '../config/env.js';
import { githubConfig, linkedinConfig } from '../config/integrations.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import { GithubError, createGithubClient, exchangeCodeForToken, revokeToken } from '../services/github.js';
import * as li from '../services/linkedin.js';

const callbackUrl = () => `${githubConfig().serverUrl}/api/integrations/github/callback`;
const back = (res, params) => res.redirect(`${env.clientUrl}/integrations?${new URLSearchParams(params)}`);

const expired = (i) => !!i.expiresAt && i.expiresAt.getTime() <= Date.now() && !i.refreshToken;

const publicView = (i) => ({
  provider: i.provider,
  // An expired token that cannot be refreshed needs the member to reconnect, even if nothing has failed yet.
  status: expired(i) ? 'needs_reconnect' : i.status,
  accountName: i.accountName,
  scopes: i.scopes,
  connectedAt: i.connectedAt,
  expiresAt: i.expiresAt || null,
});

// Tokens are never selected here, so they cannot leak into a response.
export const listIntegrations = asyncHandler(async (req, res) => {
  const rows = await Integration.find({ userId: req.user._id }).select('+refreshToken');
  const by = Object.fromEntries(rows.map((r) => [r.provider, publicView(r)]));
  res.json({
    integrations: ['github', 'linkedin'].map((p) => by[p] || { provider: p, status: 'not_connected' }),
    configured: {
      github: !!(githubConfig().clientId && githubConfig().clientSecret),
      linkedin: !!(linkedinConfig().clientId && linkedinConfig().clientSecret),
    },
  });
});

// The browser cannot attach our JWT to a redirect, so the frontend asks for the GitHub URL and navigates to it.
// `state` is a short-lived signed token naming the user; the callback trusts nothing else.
export const githubConnect = asyncHandler(async (req, res) => {
  const { clientId, clientSecret, scope, oauthUrl } = githubConfig();
  if (!clientId || !clientSecret) throw new AppError('GitHub is not configured on the server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.', 503);
  const state = jwt.sign({ sub: String(req.user._id), provider: 'github', purpose: 'oauth' }, env.jwtSecret, { expiresIn: '10m' });
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: callbackUrl(), scope, state, allow_signup: 'false' });
  res.json({ url: `${oauthUrl}/login/oauth/authorize?${q}` });
});

export const githubCallback = asyncHandler(async (req, res) => {
  const { code, state, error } = req.query;
  if (error) return back(res, { github: 'error', reason: 'GitHub authorization was cancelled or denied' });

  let userId;
  try {
    const p = jwt.verify(String(state || ''), env.jwtSecret);
    if (p.purpose !== 'oauth' || p.provider !== 'github') throw new Error('wrong purpose');
    userId = p.sub;
  } catch {
    return back(res, { github: 'error', reason: 'The connection request expired or was invalid. Please try again.' });
  }
  if (!code) return back(res, { github: 'error', reason: 'GitHub did not send an authorization code' });

  try {
    const { accessToken, scopes } = await exchangeCodeForToken(String(code), callbackUrl());
    const account = await createGithubClient(accessToken).getUser();
    await Integration.updateOne(
      { userId, provider: 'github' },
      { $set: { accessToken: encrypt(accessToken), scopes, accountId: String(account.id), accountName: account.login, status: 'connected', connectedAt: new Date() } },
      { upsert: true, setDefaultsOnInsert: true }
    );
    return back(res, { github: 'connected' });
  } catch (e) {
    const reason = e instanceof GithubError || e instanceof AppError ? e.message : 'Could not complete the GitHub connection';
    if (!(e instanceof GithubError || e instanceof AppError)) console.error(e);
    return back(res, { github: 'error', reason });
  }
});

// ---- LinkedIn ----
const liCallbackUrl = () => `${linkedinConfig().serverUrl}/api/integrations/linkedin/callback`;
const backLi = (res, params) => res.redirect(`${env.clientUrl}/integrations?${new URLSearchParams(params)}`);

export const linkedinConnect = asyncHandler(async (req, res) => {
  const { clientId, clientSecret, scope, oauthUrl } = linkedinConfig();
  if (!clientId || !clientSecret) throw new AppError('LinkedIn is not configured on the server. Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET.', 503);
  const state = jwt.sign({ sub: String(req.user._id), provider: 'linkedin', purpose: 'oauth' }, env.jwtSecret, { expiresIn: '10m' });
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: liCallbackUrl(), state, scope });
  res.json({ url: `${oauthUrl}/oauth/v2/authorization?${q}` });
});

export const linkedinCallback = asyncHandler(async (req, res) => {
  const { code, state, error, error_description: desc } = req.query;
  if (error) return backLi(res, { linkedin: 'error', reason: desc ? String(desc) : 'LinkedIn authorization was cancelled or denied' });

  let userId;
  try {
    const p = jwt.verify(String(state || ''), env.jwtSecret);
    if (p.purpose !== 'oauth' || p.provider !== 'linkedin') throw new Error('wrong purpose');
    userId = p.sub;
  } catch {
    return backLi(res, { linkedin: 'error', reason: 'The connection request expired or was invalid. Please try again.' });
  }
  if (!code) return backLi(res, { linkedin: 'error', reason: 'LinkedIn did not send an authorization code' });

  try {
    const token = await li.exchangeCodeForToken(String(code), liCallbackUrl());
    if (!token.scopes.includes('w_member_social')) {
      return backLi(res, { linkedin: 'error', reason: 'LinkedIn did not grant permission to post. Add the "Share on LinkedIn" product to your LinkedIn app and approve all permissions.' });
    }
    const me = await li.createLinkedinClient(token.accessToken).getUserInfo();
    if (!me?.sub) throw new li.LinkedinError('LinkedIn did not identify your profile', 'rejected');
    await Integration.updateOne(
      { userId, provider: 'linkedin' },
      { $set: {
        accessToken: encrypt(token.accessToken),
        refreshToken: token.refreshToken ? encrypt(token.refreshToken) : '',
        expiresAt: token.expiresAt, scopes: token.scopes, accountId: String(me.sub), accountName: me.name || '', status: 'connected', connectedAt: new Date(),
      } },
      { upsert: true, setDefaultsOnInsert: true }
    );
    return backLi(res, { linkedin: 'connected' });
  } catch (e) {
    const known = e instanceof li.LinkedinError || e instanceof AppError;
    if (!known) console.error(e);
    return backLi(res, { linkedin: 'error', reason: known ? e.message : 'Could not complete the LinkedIn connection' });
  }
});

async function githubClientFor(req) {
  const i = await Integration.findOne({ userId: req.user._id, provider: 'github' }).select('+accessToken');
  if (!i) throw new AppError('Connect your GitHub account first.', 409);
  if (i.status !== 'connected') throw new AppError('GitHub needs to be reconnected.', 409);
  return { client: createGithubClient(decrypt(i.accessToken)), integration: i };
}

// GitHub errors from read-only calls map to a clean API error; a rejected token flags the account for reconnection.
async function viaGithub(req, fn) {
  const { client, integration } = await githubClientFor(req);
  try {
    return await fn(client);
  } catch (e) {
    if (!(e instanceof GithubError)) throw e;
    if (e.kind === 'unauthorized') {
      await Integration.updateOne({ _id: integration._id }, { $set: { status: 'needs_reconnect' } });
      throw new AppError('GitHub rejected the saved token. Please reconnect.', 409);
    }
    throw new AppError(e.message, e.kind === 'notfound' ? 404 : 502);
  }
}

export const githubRepos = asyncHandler(async (req, res) => {
  res.json({ repos: await viaGithub(req, (c) => c.listRepos()) });
});

export const githubBranches = asyncHandler(async (req, res) => {
  const { owner, repo } = req.params;
  res.json({ branches: await viaGithub(req, (c) => c.listBranches(owner, repo)) });
});

export const disconnect = asyncHandler(async (req, res) => {
  const i = await Integration.findOne({ userId: req.user._id, provider: req.params.provider }).select('+accessToken');
  if (!i) throw new AppError('That account is not connected', 404);
  if (i.provider === 'github' || i.provider === 'linkedin') {
    try {
      await (i.provider === 'github' ? revokeToken : li.revokeToken)(decrypt(i.accessToken));
    } catch {
      /* token unreadable or revoke failed; still disconnect locally */
    }
  }
  await i.deleteOne();
  res.json({ ok: true });
});
