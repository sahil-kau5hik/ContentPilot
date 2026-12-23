import http from 'node:http';

export const LI_TOKEN = 'li_token';

// Stand-in for the LinkedIn endpoints ContentPilot uses: OAuth, userinfo, Images API, Posts API.
export async function startFakeLinkedin() {
  const s = {
    posts: [], images: new Map(), tokens: new Set(['li_token', 'li_token2', 'li_short']),
    inits: 0, uploads: 0, postRequests: 0, revokeCalls: 0, refreshCalls: 0,
    expectVersion: '202606', seenHeaders: [],
    injectInit: [], injectUpload: [], injectPost: [], initUploadUrl: null, postDelayMs: 0,
    url: '',
  };
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const raw = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (req.method === 'GET' && p === '/oauth/v2/authorization') {
      res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}?code=good-code&state=${url.searchParams.get('state')}` });
      return res.end();
    }
    const body = await raw(req);

    if (req.method === 'POST' && p === '/oauth/v2/accessToken') {
      const f = new URLSearchParams(body.toString());
      const full = 'openid,profile,w_member_social';
      if (f.get('grant_type') === 'refresh_token') {
        s.refreshCalls += 1;
        return f.get('refresh_token') === 'li_refresh'
          ? send(res, 200, { access_token: 'li_token2', expires_in: 5184000, refresh_token: 'li_refresh2', scope: full })
          : send(res, 400, { error: 'invalid_request', error_description: 'The provided authorization grant or refresh token is invalid, expired or revoked.' });
      }
      if (f.get('client_id') !== 'lid' || f.get('client_secret') !== 'lsecret') return send(res, 401, { error: 'invalid_client', error_description: 'Client authentication failed' });
      switch (f.get('code')) {
        case 'good-code': return send(res, 200, { access_token: 'li_token', expires_in: 5184000, scope: full });
        case 'noscope-code': return send(res, 200, { access_token: 'li_token', expires_in: 5184000, scope: 'openid,profile' });
        case 'refresh-code': return send(res, 200, { access_token: 'li_short', expires_in: 60, refresh_token: 'li_refresh', refresh_token_expires_in: 31536000, scope: full });
        default: return send(res, 400, { error: 'invalid_request', error_description: 'The provided authorization grant is invalid, expired or revoked.' });
      }
    }
    if (req.method === 'POST' && p === '/oauth/v2/revoke') { s.revokeCalls += 1; return send(res, 200); }

    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!s.tokens.has(token)) return send(res, 401, { status: 401, message: 'Invalid access token' });

    if (p === '/v2/userinfo') return send(res, 200, { sub: 'abc123', name: 'Sahil Dev' });

    if (req.method === 'PUT' && p.startsWith('/upload/')) {
      s.uploads += 1;
      const inj = s.injectUpload.shift();
      if (inj?.status) return send(res, inj.status, { message: 'upload rejected' });
      s.images.set(p.split('/').pop(), body);
      return send(res, 201);
    }

    if (p.startsWith('/rest/')) {
      s.seenHeaders.push({ path: p, version: req.headers['linkedin-version'], restli: req.headers['x-restli-protocol-version'] });
      if (req.headers['linkedin-version'] !== s.expectVersion) return send(res, 426, { status: 426, code: 'NONEXISTENT_VERSION', message: 'Requested version is not active' });
      if (req.headers['x-restli-protocol-version'] !== '2.0.0') return send(res, 400, { message: 'missing X-Restli-Protocol-Version' });
      const json = body.length ? JSON.parse(body.toString()) : {};

      if (req.method === 'POST' && p === '/rest/images' && url.searchParams.get('action') === 'initializeUpload') {
        s.inits += 1;
        const inj = s.injectInit.shift();
        if (inj?.status) return send(res, inj.status, { message: inj.message || 'init failed' });
        if (json.initializeUploadRequest?.owner !== 'urn:li:person:abc123') return send(res, 400, { message: 'bad owner' });
        const id = `IMG${s.inits}`;
        s.images.set(id, null);
        return send(res, 200, { value: { uploadUrl: s.initUploadUrl || `${s.url}/upload/${id}`, uploadUrlExpiresAt: Date.now() + 3600e3, image: `urn:li:image:${id}` } });
      }

      if (req.method === 'POST' && p === '/rest/posts') {
        s.postRequests += 1;
        if (s.postDelayMs) await new Promise((r) => setTimeout(r, s.postDelayMs));
        const inj = s.injectPost.shift();
        if (inj?.status) return send(res, inj.status, { message: inj.message || 'post rejected' });
        const mediaId = json.content?.media?.id || '';
        const ok = json.author === 'urn:li:person:abc123' && typeof json.commentary === 'string' && json.visibility === 'PUBLIC'
          && json.lifecycleState === 'PUBLISHED' && s.images.get(mediaId.replace('urn:li:image:', ''));
        if (!ok) return send(res, 422, { status: 422, message: 'Invalid post: author, commentary, visibility or uploaded image missing' });
        s.posts.push(json);
        const urn = `urn:li:share:${7000 + s.posts.length}`;
        if (inj?.applyThenDrop) return void req.socket.destroy();
        if (inj?.statusAfterApply) return send(res, inj.statusAfterApply, { message: 'gateway error' });
        return send(res, 201, undefined, { 'x-restli-id': urn });
      }
    }
    return send(res, 404, { message: 'Not Found' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.url = `http://127.0.0.1:${server.address().port}`;
  s.close = () => server.close();
  return s;
}
