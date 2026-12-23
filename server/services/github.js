import crypto from 'node:crypto';
import { githubConfig } from '../config/integrations.js';

/**
 * kind tells the publisher what a failure means:
 *   unauthorized  token rejected (401)                      -> definitely not applied, reconnect needed
 *   ratelimit     403/429                                    -> definitely not applied
 *   notfound      404                                        -> definitely not applied
 *   conflict      409/422                                    -> definitely not applied (file SHA problems)
 *   rejected      other 4xx                                  -> definitely not applied
 *   unknown       network error, timeout, 5xx                -> the write MAY have been applied
 */
export class GithubError extends Error {
  constructor(message, kind, status) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

const kindFor = (status) => {
  if (status === 401) return 'unauthorized';
  if (status === 403 || status === 429) return 'ratelimit';
  if (status === 404) return 'notfound';
  if (status === 409 || status === 422) return 'conflict';
  if (status >= 500) return 'unknown';
  return 'rejected';
};

// Git blob SHA-1 of file content: how GitHub identifies a file's contents.
export const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

export function createGithubClient(token, { timeoutMs = 60_000 } = {}) {
  const { apiUrl } = githubConfig();

  async function request(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${apiUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ContentPilot',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new GithubError(e.name === 'AbortError' ? 'GitHub did not respond in time' : `Could not reach GitHub (${e.cause?.code || e.message})`, 'unknown');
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
      const detail = data?.message ? `: ${data.message}` : '';
      throw new GithubError(`GitHub responded ${res.status}${detail}`, kindFor(res.status), res.status);
    }
    return { data, headers: res.headers };
  }

  return {
    async getUser() {
      return (await request('GET', '/user')).data;
    },

    // Repositories the user can push to, newest activity first (capped at 500).
    async listRepos() {
      const out = [];
      for (let page = 1; page <= 5; page += 1) {
        const { data } = await request('GET', `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
        out.push(...data);
        if (data.length < 100) break;
      }
      return out
        .filter((r) => r.permissions?.push)
        .map((r) => ({ fullName: r.full_name, private: r.private, defaultBranch: r.default_branch }));
    },

    async listBranches(owner, repo) {
      const out = [];
      for (let page = 1; page <= 3; page += 1) {
        const { data } = await request('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100&page=${page}`);
        out.push(...data);
        if (data.length < 100) break;
      }
      return out.map((b) => b.name);
    },

    // Returns { sha, htmlUrl } or null when the file does not exist on that branch.
    async getFile(owner, repo, path, branch) {
      try {
        const { data } = await request('GET', `/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`);
        if (Array.isArray(data) || data.type !== 'file') throw new GithubError(`"${path}" exists on GitHub but is not a file`, 'rejected', 422);
        return { sha: data.sha, htmlUrl: data.html_url };
      } catch (e) {
        if (e instanceof GithubError && e.kind === 'notfound') return null;
        throw e;
      }
    },

    // Creates the file, or updates it when `sha` of the existing file is supplied.
    async putFile({ owner, repo, path, branch, content, message, sha }) {
      const { data } = await request('PUT', `/repos/${owner}/${repo}/contents/${encodePath(path)}`, {
        message,
        branch,
        content: content.toString('base64'),
        ...(sha ? { sha } : {}),
      });
      return { commitSha: data.commit?.sha || '', fileUrl: data.content?.html_url || '' };
    },

    async latestCommitSha(owner, repo, path, branch) {
      const { data } = await request('GET', `/repos/${owner}/${repo}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(branch)}&per_page=1`);
      return data?.[0]?.sha || '';
    },
  };
}

export async function exchangeCodeForToken(code, redirectUri) {
  const { oauthUrl, clientId, clientSecret } = githubConfig();
  let res;
  try {
    res = await fetch(`${oauthUrl}/login/oauth/access_token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'ContentPilot' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GithubError('Could not reach GitHub to finish connecting', 'unknown');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || !data.access_token) {
    throw new GithubError(data.error_description || data.error || 'GitHub did not return an access token', 'rejected', res.status);
  }
  return { accessToken: data.access_token, scopes: (data.scope || '').split(',').filter(Boolean) };
}

// Best effort: ask GitHub to invalidate the token. Failure is not an error for the user.
export async function revokeToken(token) {
  const { apiUrl, clientId, clientSecret } = githubConfig();
  if (!clientId || !clientSecret) return;
  try {
    await fetch(`${apiUrl}/applications/${clientId}/token`, {
      method: 'DELETE',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'ContentPilot',
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    /* ignore */
  }
}
