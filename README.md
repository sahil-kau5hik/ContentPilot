# ContentPilot

Upload 30 days of content once, then publish each day's **LinkedIn post (text + image)** and **GitHub PDF** with **one manual click**. Nothing is ever published automatically: every publish needs your click and a confirmation.

MERN stack (React + Vite + Tailwind, Express, MongoDB), the official LinkedIn Posts/Images APIs, the official GitHub REST API, and Supabase Storage for files. Deploys to Vercel (frontend), Render (API), MongoDB Atlas and Supabase.

- API reference: [docs/API.md](docs/API.md)
- Everything below is covered by 116 automated backend tests plus browser runs of every screen.

## What has and has not been verified

| Verified | How |
|---|---|
| All backend logic, including the concurrency and duplicate-protection guarantees | 116 tests on **real MongoDB 8.3**, repeated runs, plus deliberately breaking each safeguard to confirm the tests fail |
| The whole UI, under the production security headers | browser runs with zero console errors and zero Content-Security-Policy violations |
| Production start-up, shutdown, misconfiguration errors | the real server process, run in production mode |
| **GitHub, LinkedIn and Supabase** | **only against fake servers that imitate their APIs.** I could not reach the real services. The first real run is the true test: use a throwaway repository and a LinkedIn post you are happy to delete (posts are public) |

## Quick start (local)

Requirements: Node 20+ and a MongoDB (local `mongod`, or a free MongoDB Atlas cluster).

```bash
# 1. API
cd server
cp .env.example .env        # set MONGODB_URI and JWT_SECRET (32+ chars); the rest is optional for a first look
npm install
npm run dev                 # http://localhost:5000

# 2. Frontend (new terminal)
cd client
npm install
npm run dev                 # http://localhost:5173 (proxies /api to :5000)
```

Open http://localhost:5173, create an account, create a campaign, and generate a sample ZIP to try the flow:

```bash
cd server && npm run sample-zip        # writes sample-campaign.zip: 30 days of placeholder text, PNGs and PDFs
```

Uploading needs Supabase and publishing needs GitHub/LinkedIn (set those up below). Checking a ZIP and everything else works without them.

**Tests:** `cd server && npm test`. They need a MongoDB at `MONGODB_URI`, **drop that database**, and need no accounts at GitHub, LinkedIn or Supabase (fakes are built in). Point it at a throwaway database such as `contentpilot_test`. Use **real MongoDB**: the duplicate-protection guarantees rely on MongoDB applying single-document updates atomically, and the concurrency tests check exactly that. Look-alike databases don't provide it (one I tried lost 18 of 40 concurrent updates), which makes those tests meaningless there.

## Using it

1. **Campaigns:** create one (name, start date, duration, and the GitHub repository, branch and folder for the PDFs).
2. **Bulk Upload:** pick the campaign and a ZIP, press **Check ZIP** (shows exactly what is wrong, per day), then **Upload**. Individual days can be edited or have their image/PDF replaced from the **Content Calendar**.
3. **Integrations:** connect GitHub and LinkedIn.
4. **Publish Center:** each day shows a checklist per platform. **Publish Today's Content** opens a confirmation that lists what will be sent where; nothing goes out until you confirm. Earlier unpublished days appear below for catch-up, and any day can be published (with a warning if it isn't scheduled for today).
5. **Publishing History:** every attempt, with filters.

### What happens when you publish

LinkedIn and GitHub are handled **independently, one after the other** (LinkedIn first). If one fails, is blocked or is skipped, the other still goes ahead and its result is kept. Failed platforms can be retried on their own ("Retry GitHub only" never touches LinkedIn, and the reverse).

**Duplicate protection**, in layers:

1. The request must say `confirm: true`, so a stray or replayed call cannot publish.
2. An `Idempotency-Key` (the app makes one per confirmation dialog) makes a repeated request return the first answer without sending anything.
3. Each platform is **claimed atomically** in the database before anything is sent, so two clicks, two tabs or a retry cannot both publish.
4. An already-published platform is refused.
5. **Unknown results are never guessed.** A timeout is not treated as a failure.
   - *GitHub:* the day becomes "uncertain". A retry first compares the file on GitHub with your PDF; if identical it is recorded as published without a second commit.
   - *LinkedIn:* the day becomes "uncertain" and is **never retried automatically**, because LinkedIn has no idempotency key and an app with only the posting permission cannot read posts back. The app asks you to look at your profile and answer "it is posted" (optionally with the link) or "it is not there". This costs you one manual check in a rare case; it is the only way to rule out a duplicate public post.

A crashed attempt left "publishing" is recovered the same way (GitHub verifies; LinkedIn asks you).

## ZIP format

```
30-Day-Campaign/            (the top-level folder is optional)
├── manifest.json
├── Day-01/  post.txt  image.jpg  solution.pdf
└── Day-02/  ...
```

```json
{ "days": [ { "day": 1, "text": "Day-01/post.txt", "image": "Day-01/image.jpg", "pdf": "Day-01/solution.pdf" } ] }
```

Every day of the campaign must appear once; paths are relative to the manifest and must stay inside the ZIP; text is UTF-8 up to 3000 characters; images are JPG/PNG up to 5 MB; PDFs up to 20 MB; the ZIP is up to 100 MB, 500 entries and 200 MB extracted. File types are checked by content, not just extension. Days already published (or in progress) are never overwritten: their entries are ignored with a warning, and such days may be left out of the manifest. Uploads are all-or-nothing for storage: if any file fails, every file from that run is removed and the database is untouched.

LinkedIn treats `( ) [ ] { } < > @ | ~ _ * # \` in post text as markup, and an unescaped `(` can cut a post off silently, so the app escapes these for you. `#tags` containing a letter become real hashtags; `#1` and `C#` stay plain text.

## Setting up the integrations

### Supabase Storage (files)

1. Create a Supabase project, then **Storage → New bucket** named `contentpilot`, marked **Public**.
2. Put the project URL and the **service_role** key in the server's `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The service key stays on the server only.

Why public: image and PDF URLs are shown in the app and fetched when publishing. Object paths contain a random UUID so they cannot be guessed, but anyone holding a URL can open that file. Don't put anything secret in a campaign.

### GitHub

1. GitHub → Settings → Developer settings → **OAuth Apps → New OAuth App**. Homepage: your frontend URL. **Callback URL:** `<SERVER_URL>/api/integrations/github/callback` (locally `http://localhost:5000/api/integrations/github/callback`).
2. Put the Client ID and a generated secret in `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`. Also set `SERVER_URL` and `TOKEN_ENCRYPTION_KEY` (see `.env.example`).
3. In the app: Integrations → Connect GitHub, then edit a campaign and pick the repository, branch and folder.

The app asks for the `repo` scope so it can write to private repositories; set `GITHUB_OAUTH_SCOPE=public_repo` to limit it to public ones. If the repository belongs to an organisation that restricts OAuth apps, an owner must approve it. GitHub OAuth tokens do not expire; if GitHub rejects one, the Integrations page shows "Reconnect". Each PDF is saved as `<folder>/Day-NN/<file>.pdf`; an existing file is updated using its SHA.

### LinkedIn

1. Create an app in the LinkedIn Developer Portal. As far as I know LinkedIn asks you to associate it with a LinkedIn Page; a page you own is fine.
2. On the **Products** tab add **Share on LinkedIn** (gives `w_member_social`, needed to post) and **Sign In with LinkedIn using OpenID Connect** (gives `openid profile`, needed to identify your profile). Third-party write-ups describe both as self-serve with no review, but I could not confirm that on LinkedIn's own pages, so check what your portal shows. If either needs approval, posting will not work until it is granted.
3. On the **Auth** tab add the redirect URL `<SERVER_URL>/api/integrations/linkedin/callback`.
4. Put the Client ID and secret in `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET`, then Integrations → Connect LinkedIn.

**Reconnect about every 60 days.** LinkedIn access tokens last about 60 days and refresh tokens are normally only issued to approved partners. The Integrations page shows the days remaining and warns in the last 7; an expired connection blocks publishing with a clear message rather than failing midway. If your app does receive a refresh token, it is used automatically.

**API version.** Requests carry a `LinkedIn-Version` header (`LINKEDIN_API_VERSION`, default `202606`). LinkedIn retires each monthly version after roughly a year. If posting fails with a message mentioning this variable, set it to a newer `YYYYMM` value. This is the most likely thing to need updating over time.

Posts are **public** on your personal profile and consist of the text plus one image.

## Deploying to production

```
 Browser ──► Vercel (React app)  ──── API calls ───►  Render (Express API) ──► MongoDB Atlas
                                                            │
                                                            ├──► Supabase Storage (files)
                                                            └──► GitHub / LinkedIn APIs
```

Do the steps in this order, because each one produces an address the next needs.

**1. MongoDB Atlas.** Create a free cluster and a database user with a strong password. Under *Network Access*, allow the API to connect: Render's free plan has no fixed outbound IP, so the usual setting is "allow from anywhere" (`0.0.0.0/0`), protected by the password and TLS. If you want it tighter, Render publishes outbound IP ranges you can allow instead (check their docs). Copy the connection string as `MONGODB_URI`.

**2. Supabase.** Create the public bucket as described above.

**3. Render (API).** Push this repository to GitHub, then in Render choose **New → Blueprint** and select it; `render.yaml` defines the service. Render generates `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY` for you and asks for the rest:

| Variable | Value |
|---|---|
| `MONGODB_URI` | from Atlas |
| `ALLOWED_EMAILS` | **your email** (registration is closed in production unless this or `REGISTRATION_OPEN=true` is set) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | from Supabase |
| `GITHUB_CLIENT_ID/SECRET`, `LINKEDIN_CLIENT_ID/SECRET` | from the apps you created |
| `SERVER_URL`, `CLIENT_URL` | you don't have these yet: enter any placeholder, then fix them in steps 4–5 |

When the service is live, note its address (for example `https://contentpilot-api.onrender.com`) and check `https://…/api/health` returns `{"ok":true,"database":"up"}`. Set `SERVER_URL` to that address.

**4. Vercel (frontend).** Import the repository, set **Root Directory** to `client`, and add the environment variable `VITE_API_URL` = `https://<your-render-address>/api`. Deploy. `client/vercel.json` adds the single-page routing and the security headers (strict Content-Security-Policy, HSTS, no framing). Changing `VITE_API_URL` later needs a redeploy because it is baked in at build time.

**5. Close the loop.** On Render set `CLIENT_URL` to your Vercel address (no trailing slash; several can be comma-separated) and save, which restarts the API. Then update the OAuth apps: the GitHub callback `https://<render>/api/integrations/github/callback` and the LinkedIn redirect `https://<render>/api/integrations/linkedin/callback`.

**6. First run.** Open the Vercel address, register with your allowed email, Integrations → connect both, create a campaign, run `npm run sample-zip` locally and upload it, then publish **Day 1** to a throwaway repository and expect a public LinkedIn post (delete it from LinkedIn afterwards if it is only a test).

### All server environment variables

See [`server/.env.example`](server/.env.example); every variable is explained there. Required in production: `MONGODB_URI`, `JWT_SECRET` (32+ chars), `CLIENT_URL`. The server **refuses to start** with a clear message if one is missing, if GitHub/LinkedIn is configured without a valid `TOKEN_ENCRYPTION_KEY`, or if MongoDB cannot be reached. Frontend: `client/.env.example` (`VITE_API_URL`).

## Security

**In place**

- Passwords hashed with bcrypt (cost 12); sign-in gives one message for "unknown email" and "wrong password"; sign-in/up attempts are rate limited.
- JWT authentication on every route except health, register, login and the OAuth callbacks (a test checks that **every** protected route rejects unauthenticated requests). Every query is scoped to the signed-in user; other users' records answer 404.
- GitHub and LinkedIn tokens are **encrypted at rest** (AES-256-GCM) and never sent to the browser or written to logs. OAuth uses a signed, 10-minute `state`.
- Strict input typing (a JSON object where a string is expected is rejected, so nothing can be coerced into a query), validated IDs and enums, request size limits, upload type/size checks by file content, and ZIP-bomb limits measured on the bytes actually extracted.
- The status of a publish is never taken from the client; success is recorded only after GitHub/LinkedIn confirms it.
- CORS allows only your frontend origin(s); security headers via `helmet`; API responses are `no-store`; error messages are generic in production; request logs never include query strings (OAuth codes).
- Frontend CSP forbids inline scripts, `eval` and framing; the app uses no `innerHTML`/`dangerouslySetInnerHTML`.
- `npm audit`: 0 known vulnerabilities in both packages at the time of writing. Re-run it periodically.

**Know the limits**

- The sign-in token lives in the browser's local storage (the standard trade-off for a frontend and API on different domains). The strict CSP and the absence of unsafe DOM APIs are the mitigation. There is no server-side logout: a token stays valid until it expires (7 days), and changing `JWT_SECRET` signs everyone out.
- **There is no password reset or password change** (single-user tool). Keep your password safe; if it is lost the only recovery is deleting your user record in Atlas and starting again.
- The storage bucket is public (see above); the GitHub scope `repo` is broad (see above); Atlas may need to allow all IPs on Render's free plan.
- No two-factor authentication or email verification.

## Operating it

- **Free-tier sleep:** Render's free plan sleeps after about 15 idle minutes, so the first request afterwards takes a while. A paid instance is always on. Publishing needs the API awake; the one click simply waits.
- **Memory:** the free instance has 512 MB. A maximum-size ZIP (100 MB, up to 200 MB extracted) is held in memory and could get close to that. Normal campaigns are far smaller.
- **Deploys:** the server shuts down gracefully on `SIGTERM` (finishes in-flight requests), so a deploy rarely interrupts a publish. If one ever did, the day is recovered as "uncertain" and you are asked to confirm rather than risking a duplicate.
- **Backups:** your campaigns and history live in Atlas; enable its backups if it matters to you. The content files live in Supabase.
- **Routine upkeep:** reconnect LinkedIn every ~60 days; bump `LINKEDIN_API_VERSION` when LinkedIn retires it; run `npm audit`.

### Troubleshooting

| Symptom | Likely cause |
|---|---|
| Server exits at start with "Configuration error" | the message says which variable is missing or invalid |
| "Could not connect to MongoDB" | wrong `MONGODB_URI`, or Atlas Network Access blocks Render |
| Browser shows network/CORS errors | `CLIENT_URL` on Render doesn't exactly match the Vercel address (scheme, no trailing slash) |
| Pages load but every call fails | `VITE_API_URL` is wrong or missing (rebuild after changing it) |
| "Registration is closed" | set `ALLOWED_EMAILS` on Render |
| Connect GitHub/LinkedIn bounces with an error | callback URL in the provider's app doesn't match `SERVER_URL` exactly, or the products/permissions aren't enabled |
| "storage is not configured" on upload | `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` missing, or the bucket doesn't exist or isn't public |
| LinkedIn error mentioning `LINKEDIN_API_VERSION` | LinkedIn retired that version: set a newer `YYYYMM` |
| A day shows "Uncertain" | the result of a send was unknown: confirm it in the Publish Center (LinkedIn) or retry (GitHub verifies first) |

## Project structure

```
contentpilot/
├── render.yaml               Render blueprint for the API
├── docs/API.md               API reference
├── client/                   React + Vite + Tailwind (deploys to Vercel; vercel.json = routing + security headers)
│   └── src/{components,pages,services,hooks,context}
└── server/                   Express API (deploys to Render)
    ├── config/  models/  routes/  controllers/  middleware/  utils/
    ├── services/             publishers, GitHub/LinkedIn clients, ZIP reader/validator, storage, readiness, orchestrator
    ├── scripts/              sample-ZIP generator
    └── tests/                116 tests + fake GitHub / LinkedIn servers
```

## Known limitations

- LinkedIn posts are always public, text plus one image, to your personal profile (no company pages, no scheduling: publishing is manual by design).
- An unknown LinkedIn result needs a manual check (explained above); LinkedIn needs reconnecting about every 60 days.
- Day dates are plain calendar dates (no per-campaign time zone); "today" is your browser's local date.
- GitHub, LinkedIn and Supabase have been exercised only against imitations of their APIs (see the table at the top).
