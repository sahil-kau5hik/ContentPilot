# ContentPilot API

Base path: `/api`. All bodies are JSON unless marked multipart. Every endpoint except the health check, register, login and the two OAuth callbacks requires `Authorization: Bearer <token>`.

## Conventions

| | |
|---|---|
| Errors | `{ "message": "human readable" }` with an HTTP status. Validation errors report the first problem. |
| `401` | missing, expired or invalid token |
| `403` | registration not allowed for this email / server |
| `404` | not found **or not yours**. Other users' records are indistinguishable from missing ones |
| `409` | the record is in a state that does not allow this (already published, in progress, not connected, needs confirmation) |
| `413` / `422` | too large / invalid input (a JSON object or array where a string is expected is rejected, never coerced) |
| `429` | rate limited. Limits per IP: 300 requests/min overall; 30 sign-in or sign-up attempts per 15 min; 60 uploads/publishes per hour |
| `5xx` | server or upstream problem. In production the message is generic |
| Caching | every `/api` response is `Cache-Control: no-store` |
| Dates | campaign days are date-only (`YYYY-MM-DD`), stored at UTC midnight. "Today" is the date the client sends as `?date=` |

## Health

`GET /api/health` → `200 { ok: true, database: "up" }`, or `503 { ok: false, database: "down" }`. No auth. Used by the host's health check.

## Authentication

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/auth/register` | `{ name (≤80), email, password (8–128) }` | `201 { token, user: { id, name, email } }`. `403` if registration is closed or the email is not in `ALLOWED_EMAILS`; `409` if the email exists |
| POST | `/auth/login` | `{ email, password }` | `200 { token, user }`. `401 "Invalid email or password"` for both unknown email and wrong password |
| GET | `/auth/me` | | `200 { user }` |

Tokens last `JWT_EXPIRES_IN` (default 7 days). Emails are lower-cased only.

## Dashboard

| Method | Path | Returns |
|---|---|---|
| GET | `/dashboard/stats` | `{ total, published, pending, failed }` (days across all campaigns; "failed" includes partially published days) |
| GET | `/dashboard/today?date=YYYY-MM-DD` | `{ items: [DailyContent + campaignId: { _id, name }] }` |
| GET | `/dashboard/activity` | `{ items: [PublishLog] }` (latest 10) |
| GET | `/dashboard/overdue?date=YYYY-MM-DD` | days scheduled before `date` that are not fully published, newest first, up to 20 |

## Campaigns

| Method | Path | Notes |
|---|---|---|
| POST | `/campaigns` | `{ name, description?, startDate, durationDays? (1–365, default 30), skipDays? (0–30, default 0), publishTime? ("HH:MM", default "09:00"), github?: { repo: "owner/name", branch, folder } }` → `201 { campaign }`. Creates one pending day record per day spaced by `skipDays + 1` days |
| GET | `/campaigns` | `{ campaigns: [campaign + counts: { total, published, failed, pending }] }` |
| GET | `/campaigns/:id` | `{ campaign }` |
| PUT | `/campaigns/:id` | any of `name, description, startDate, skipDays, publishTime, github` (github fields are merged). A new `startDate` or `skipDays` reschedules days that are not published. `durationDays` cannot change |
| DELETE | `/campaigns/:id` | removes the campaign, its days and its history. Nothing on LinkedIn or GitHub is touched |
| GET | `/campaigns/:id/content` | `{ items: [DailyContent] }` ordered by day |
| GET | `/campaigns/:id/history` | same as `/history`, for one campaign |

`github.folder` is normalised (slashes trimmed) and may not contain `..`.

## Bulk upload

Both take multipart form data with one field, `file` (a `.zip`, up to 100 MB). ZIP format and limits are in the README.

| Method | Path | Result |
|---|---|---|
| POST | `/campaigns/:id/validate` | `200 { valid, errors: [{ day, field, message }], warnings: [{ day, message }], summary: { totalDays, daysReady, errorCount } }`. Stores nothing. Works without storage configured |
| POST | `/campaigns/:id/content/bulk` | validates, then uploads and saves. `200 { updatedDays, updated: [day], skipped: [{ day, platform }], warnings }`. `422 { message, errors, warnings }` if invalid (nothing uploaded). `503` if storage is not configured. If any file fails to upload, every file from the run is removed and the database is untouched |

Platforms that are already published or in progress are never overwritten.

## Content (one day)

| Method | Path | Notes |
|---|---|---|
| GET | `/content/:id` | `{ item }` |
| PUT | `/content/:id` | JSON `{ text }` (≤3000), **or** multipart with any of `text`, `image` (JPG/PNG ≤5 MB), `pdf` (≤20 MB). `409` when that platform is publishing, published or uncertain. Statuses, IDs and URLs can never be set by the client |
| GET | `/content/:id/status` | `{ item, campaign: { _id, name, github }, readiness: { linkedin, github }, logs }` where each readiness is `{ action, message, checks: [{ label, ok, detail }] }`. Sends nothing |

`readiness.action`: `done` (published), `publish` (ready), `retry` (failed before, will be sent again), `confirm` (LinkedIn result unknown, needs your answer), `wait` (attempt in progress), `blocked` (something is missing; `message` says what).

## Publishing

| Method | Path | Body | Behaviour |
|---|---|---|---|
| POST | `/content/:id/publish` | `{ "confirm": true }`, optional header `Idempotency-Key` (8–128 chars of `A-Za-z0-9_.:-`) | **The one click.** Runs LinkedIn, then GitHub, independently |
| POST | `/content/:id/retry/github` | | upload (or retry) this day's PDF only |
| POST | `/content/:id/retry/linkedin` | | post (or retry) this day's text + image only |
| POST | `/content/:id/resolve/linkedin` | `{ outcome: "posted" \| "not_posted", postUrl? }` | answer for a day whose LinkedIn result is unknown. Sends nothing to LinkedIn. `postUrl` must be an `https://www.linkedin.com/…` address |

**`/publish` response** (`200` whenever the attempt ran):

```json
{
  "item": { "...DailyContent": "..." },
  "results": {
    "linkedin": { "status": "published", "message": "Posted to LinkedIn." },
    "github":   { "status": "failed",    "message": "GitHub responded 403: …" }
  },
  "overallStatus": "partial"
}
```

Per-platform `status`: `published`, `failed`, `uncertain` (may or may not have happened), `skipped` (already published, nothing sent), `blocked` (needs your confirmation, or in progress), `not_attempted` (a precondition was missing), `error` (unexpected server error; check the day's status before retrying).

`4xx` means nothing was attempted (missing `confirm`, unknown day, malformed or reused key, key already running). Re-sending with the same `Idempotency-Key` returns the first response with header `Idempotent-Replay: true` and sends nothing; a second request with the same key while the first is running gets `409`. Keys are remembered for 24 hours.

The retry endpoints return `{ item, result: { status, message } }` with the same meaning of `status`.

## Publishing history

`GET /history?campaign=<id>&platform=linkedin|github&status=published|failed|uncertain&page=1&limit=25` (limit ≤ 100; each filter takes a single value)
→ `{ items: [PublishLog], total, page, pages }`, newest first.

`PublishLog`: `{ campaignName, dayNumber, platform, status, externalUrl, error, retryCount, createdAt }`.

## Integrations

| Method | Path | Notes |
|---|---|---|
| GET | `/integrations` | `{ integrations: [{ provider, status: connected \| needs_reconnect \| not_connected, accountName, scopes, connectedAt, expiresAt }], configured: { github, linkedin } }`. Tokens are never returned. An expired LinkedIn connection reports `needs_reconnect` |
| GET | `/integrations/github/connect` | `{ url }`: send the browser there |
| GET | `/integrations/linkedin/connect` | `{ url }` |
| GET | `/integrations/github/callback`, `/integrations/linkedin/callback` | called by the provider, authenticated by a signed 10-minute `state`. Redirects to `<CLIENT_URL>/integrations?github=connected` (or `linkedin=`), or `…=error&reason=…` |
| GET | `/integrations/github/repos` | `{ repos: [{ fullName, private, defaultBranch }] }` (repositories you can push to) |
| GET | `/integrations/github/repos/:owner/:repo/branches` | `{ branches: [name] }` |
| DELETE | `/integrations/:provider` | disconnects and asks the provider to revoke the token. `provider` is `github` or `linkedin` |

## Data model

**DailyContent** (one per campaign day; unique on `campaignId` + `dayNumber`)

```
campaignId, userId, dayNumber, scheduledDate
linkedin: { text, imageUrl, imagePath, status, postId, postUrl, publishedAt, claimedAt, error, retryCount }
github:   { pdfUrl, pdfPath, pdfName, filePath, status, commitSha, fileUrl, publishedAt, claimedAt, error, retryCount }
overallStatus: pending | partial | published | failed      (derived from the two statuses, never set by clients)
```

Platform `status`: `pending → publishing → published | failed | uncertain`. `publishing` is a short-lived claim taken atomically before anything is sent; `uncertain` means the request may have been applied.

**Other collections:** `User` (bcrypt password hash), `Campaign`, `Integration` (OAuth tokens encrypted with AES-256-GCM, one per user and provider), `PublishLog` (append-only history), `IdempotencyKey` (24 h).
