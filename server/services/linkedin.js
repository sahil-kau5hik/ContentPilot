import { linkedinConfig } from '../config/integrations.js';

/**
 * kind tells the publisher what a failure means:
 *   unauthorized  401: token expired or revoked           -> not applied, reconnect needed
 *   forbidden     403: missing permission / product       -> not applied
 *   ratelimit     429                                      -> not applied
 *   notfound      404                                      -> not applied
 *   version       426: LINKEDIN_API_VERSION retired       -> not applied, server needs a config update
 *   rejected      other 4xx                                -> not applied
 *   unknown       network error, timeout, 5xx             -> the request MAY have been applied
 */
export class LinkedinError extends Error {
  constructor(message, kind, status) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

const kindFor = (status) => {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notfound';
  if (status === 426) return 'version';
  if (status === 429) return 'ratelimit';
  if (status >= 500) return 'unknown';
  return 'rejected';
};

// ---- Post text ------------------------------------------------------------------------
// LinkedIn parses post text as "little text": | { } @ [ ] ( ) < > # \ * _ ~ are markup, and an unescaped
// "(" can silently cut the post off. Every reserved character is escaped with a backslash, except that
// real hashtags (#word containing a letter) become hashtag elements so they stay clickable.
const RESERVED = /[\\|{}@[\]()<>#*_~]/g;
const escapeText = (s) => s.replace(RESERVED, (c) => `\\${c}`);
const WORD = /[\p{L}\p{N}_]/u;

export function toCommentary(text) {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(/#([\p{L}\p{N}_]+)/gu)) {
    const afterWord = m.index > 0 && WORD.test(text[m.index - 1]); // "C#" or "a#b" are not hashtags
    const hasLetter = /\p{L}/u.test(m[1]);                          // "#1" is a number, not a hashtag
    if (afterWord || !hasLetter) continue;
    out += `${escapeText(text.slice(last, m.index))}{hashtag|\\#|${escapeText(m[1])}}`;
    last = m.index + m[0].length;
  }
  return out + escapeText(text.slice(last));
}

export const postUrl = (urn) => `https://www.linkedin.com/feed/update/${urn}/`;

// ---- HTTP ------------------------------------------------------------------------------
async function send(url, { method = 'GET', headers = {}, body, timeoutMs = 60_000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { method, headers, body, signal: ctrl.signal });
  } catch (e) {
    throw new LinkedinError(e.name === 'AbortError' ? 'LinkedIn did not respond in time' : `Could not reach LinkedIn (${e.cause?.code || e.message})`, 'unknown');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    let detail = data?.message ? `: ${data.message}` : data?.error_description ? `: ${data.error_description}` : '';
    if (res.status === 426) detail = `: the configured LinkedIn API version is no longer supported. Update LINKEDIN_API_VERSION on the server`;
    throw new LinkedinError(`LinkedIn responded ${res.status}${detail}`, kindFor(res.status), res.status);
  }
  return { data, headers: res.headers, status: res.status };
}

export function createLinkedinClient(token, { timeoutMs } = {}) {
  const { apiUrl, apiVersion } = linkedinConfig();
  const restHeaders = () => ({
    Authorization: `Bearer ${token}`,
    'LinkedIn-Version': apiVersion,
    'X-Restli-Protocol-Version': '2.0.0',
    'Content-Type': 'application/json',
  });

  return {
    // Identifies the member. `sub` is the id used in the author URN.
    async getUserInfo() {
      const { data } = await send(`${apiUrl}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 30_000 });
      return data;
    },

    // Step 1: declare the upload. Step 2 sends the bytes to the returned uploadUrl.
    async initializeImageUpload(ownerUrn) {
      const { data } = await send(`${apiUrl}/rest/images?action=initializeUpload`, {
        method: 'POST', headers: restHeaders(), body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }), timeoutMs: timeoutMs ?? 30_000,
      });
      const v = data?.value;
      if (!v?.uploadUrl || !v?.image) throw new LinkedinError('LinkedIn did not return an upload address', 'rejected');
      return { uploadUrl: v.uploadUrl, imageUrn: v.image };
    },

    async uploadImageBytes(uploadUrl, buffer) {
      const target = new URL(uploadUrl);
      const trusted = target.protocol === 'https:' && /(^|\.)(linkedin\.com|licdn\.com)$/i.test(target.hostname);
      const sameAsApi = target.origin === new URL(apiUrl).origin; // test doubles / proxies configured by the operator
      // Never send the member's token to a host we do not recognise.
      if (!trusted && !sameAsApi) throw new LinkedinError('LinkedIn returned an unexpected upload address, so nothing was sent', 'rejected');
      await send(uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: buffer, timeoutMs: timeoutMs ?? 120_000 });
    },

    // Step 3: create the post. There is no idempotency key, so this call must never be repeated blindly.
    async createImagePost({ authorUrn, text, imageUrn, altText }) {
      const { headers, status } = await send(`${apiUrl}/rest/posts`, {
        method: 'POST',
        headers: restHeaders(),
        body: JSON.stringify({
          author: authorUrn,
          commentary: toCommentary(text),
          visibility: 'PUBLIC',
          distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
          content: { media: { id: imageUrn, altText } },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        }),
        timeoutMs: timeoutMs ?? 60_000,
      });
      const urn = headers.get('x-restli-id') || '';
      return { postUrn: urn, status };
    },
  };
}

// ---- OAuth -----------------------------------------------------------------------------
async function tokenRequest(params) {
  const { oauthUrl, clientId, clientSecret } = linkedinConfig();
  const { data } = await send(`${oauthUrl}/oauth/v2/accessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }).toString(),
    timeoutMs: 20_000,
  });
  if (!data?.access_token) throw new LinkedinError('LinkedIn did not return an access token', 'rejected');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: data.expires_in ? new Date(Date.now() + Number(data.expires_in) * 1000) : null,
    scopes: String(data.scope || '').split(/[,\s]+/).filter(Boolean),
  };
}

export const exchangeCodeForToken = (code, redirectUri) => tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
// Only works for apps LinkedIn has approved for programmatic refresh; otherwise the member reconnects.
export const refreshAccessToken = (refreshToken) => tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });

export async function revokeToken(token) {
  const { oauthUrl, clientId, clientSecret } = linkedinConfig();
  if (!clientId || !clientSecret) return;
  try {
    await send(`${oauthUrl}/oauth/v2/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, token }).toString(),
      timeoutMs: 10_000,
    });
  } catch {
    /* best effort */
  }
}
