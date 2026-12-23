import http from 'node:http';
import { blobSha } from '../../services/github.js';

export const TOKEN = 'gho_testtoken';

// A small stand-in for the GitHub REST + OAuth endpoints ContentPilot uses.
export async function startFakeGithub() {
  const s = {
    files: new Map(),        // "owner/repo@branch:path" -> { content, sha }
    lastCommit: new Map(),   // same key -> commit sha
    repos: [
      { full_name: 'sahil-dev/GFG-POTD', private: false, default_branch: 'main', permissions: { push: true }, branches: ['main', 'dev'] },
      { full_name: 'sahil-dev/private-notes', private: true, default_branch: 'trunk', permissions: { push: true }, branches: ['trunk'] },
      { full_name: 'someone/readonly', private: false, default_branch: 'main', permissions: { push: false }, branches: ['main'] },
    ],
    puts: 0, commits: 0, revoked: false, tokenRevokeCalls: 0,
    injectPut: [],           // consumed one per PUT: { status, message } | { applyThenDrop: true } | { statusAfterApply }
    putDelayMs: 0,
    url: '',
  };

  const key = (o, r, b, p) => `${o}/${r}@${b}:${p}`;
  const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { resolve({}); } }); });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : {};

    if (req.method === 'POST' && p === '/login/oauth/access_token') {
      if (body.code === 'good-code') return send(res, 200, { access_token: TOKEN, scope: 'repo', token_type: 'bearer' });
      return send(res, 200, { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' });
    }
    if (req.method === 'DELETE' && p.startsWith('/applications/')) { s.tokenRevokeCalls += 1; return send(res, 204); }

    // Everything below needs the bearer token.
    if (s.revoked || req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { message: 'Bad credentials' });

    if (p === '/user') return send(res, 200, { id: 42, login: 'sahil-dev' });
    if (p === '/user/repos') return send(res, 200, s.repos);

    let m = p.match(/^\/repos\/([^/]+)\/([^/]+)\/branches$/);
    if (m) {
      const repo = s.repos.find((r) => r.full_name === `${m[1]}/${m[2]}`);
      return repo ? send(res, 200, repo.branches.map((name) => ({ name }))) : send(res, 404, { message: 'Not Found' });
    }

    m = p.match(/^\/repos\/([^/]+)\/([^/]+)\/commits$/);
    if (m) {
      const k = key(m[1], m[2], url.searchParams.get('sha'), url.searchParams.get('path'));
      return send(res, 200, s.lastCommit.has(k) ? [{ sha: s.lastCommit.get(k) }] : []);
    }

    m = p.match(/^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/);
    if (m) {
      const [, o, r, rawPath] = m;
      const path = decodeURIComponent(rawPath).split('/').map((x) => x).join('/');
      const repo = s.repos.find((x) => x.full_name === `${o}/${r}`);

      if (req.method === 'GET') {
        const f = s.files.get(key(o, r, url.searchParams.get('ref'), path));
        return f ? send(res, 200, { type: 'file', sha: f.sha, html_url: `https://github.com/${o}/${r}/blob/${url.searchParams.get('ref')}/${path}` }) : send(res, 404, { message: 'Not Found' });
      }

      if (req.method === 'PUT') {
        s.puts += 1;
        if (s.putDelayMs) await new Promise((r2) => setTimeout(r2, s.putDelayMs));
        const inj = s.injectPut.shift();
        if (inj?.status) return send(res, inj.status, { message: inj.message || 'injected failure' });
        if (!repo) return send(res, 404, { message: 'Not Found' });
        if (!repo.branches.includes(body.branch)) return send(res, 404, { message: `Branch ${body.branch} not found` });

        const k = key(o, r, body.branch, path);
        const existing = s.files.get(k);
        if (existing && !body.sha) return send(res, 422, { message: 'Invalid request. "sha" wasn\'t supplied.' });
        if (existing && body.sha !== existing.sha) return send(res, 409, { message: `${path} does not match ${body.sha}` });

        const content = Buffer.from(body.content, 'base64');
        const sha = blobSha(content);
        s.commits += 1;
        const commitSha = String(s.commits).padStart(40, 'c');
        s.files.set(k, { content, sha });
        s.lastCommit.set(k, commitSha);
        const out = { content: { sha, html_url: `https://github.com/${o}/${r}/blob/${body.branch}/${path}` }, commit: { sha: commitSha } };

        if (inj?.applyThenDrop) return void req.socket.destroy();   // applied, but the client never hears back
        if (inj?.statusAfterApply) return send(res, inj.statusAfterApply, { message: 'bad gateway' });
        return send(res, existing ? 200 : 201, out);
      }
    }
    return send(res, 404, { message: 'Not Found' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.url = `http://127.0.0.1:${server.address().port}`;
  s.close = () => server.close();
  s.seed = (o, r, b, path, buf) => { s.files.set(key(o, r, b, path), { content: buf, sha: blobSha(buf) }); s.lastCommit.set(key(o, r, b, path), 'e'.repeat(40)); };
  s.get = (o, r, b, path) => s.files.get(key(o, r, b, path));
  return s;
}
