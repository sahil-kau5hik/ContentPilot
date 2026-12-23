# Build phases: what each added and where it lives

This archive is the finished project, so every phase is included. The phases were built in order, and each one built on the last. Paths are relative to `server/` or `client/src/`.

| # | Phase | Server | Client | Tests (`server/tests/`) |
|---|---|---|---|---|
| 1 | Setup, authentication, dashboard | `config/`, `models/User.js`, `routes/authRoutes.js`, `controllers/authController.js`, `controllers/dashboardController.js`, `middleware/` | `context/AuthContext.jsx`, `context/ToastContext.jsx`, `components/Layout.jsx`, `pages/AuthPage.jsx`, `pages/Dashboard.jsx`, `hooks/useTheme.js` | `api.test.js` |
| 2 | Campaigns and day-wise content | `models/Campaign.js`, `models/DailyContent.js`, `models/PublishLog.js`, `controllers/campaignController.js`, `controllers/contentController.js` | `pages/Campaigns.jsx`, `pages/ContentCalendar.jsx`, `components/CampaignForm.jsx`, `components/EditContentModal.jsx`, `components/PreviewModal.jsx` | `campaigns.test.js` |
| 3 | ZIP bulk upload and Supabase Storage | `services/zipReader.js`, `services/bundleValidator.js`, `services/fileValidation.js`, `services/limits.js`, `services/storage.js`, `services/contentUpdater.js`, `controllers/uploadController.js`, `middleware/upload.js` | `pages/BulkUpload.jsx` | `upload.test.js` |
| 4 | GitHub integration and PDF uploads | `models/Integration.js`, `utils/crypto.js`, `services/github.js`, `services/githubPublisher.js`, `controllers/integrationController.js`, `routes/integrationRoutes.js` | `pages/Integrations.jsx`, `components/GithubTarget.jsx` | `github.test.js`, `crypto.test.js`, `helpers/fakeGithub.js` |
| 5 | LinkedIn OAuth and text + image posting | `services/linkedin.js`, `services/linkedinPublisher.js`, `services/publishState.js` | `components/LinkedinPostDialog.jsx`, `components/LinkedinResolveDialog.jsx` | `linkedin.test.js`, `linkedinText.test.js`, `helpers/fakeLinkedin.js` |
| 6 | One-click publish, independent retry, duplicate protection | `services/readiness.js`, `services/publishOrchestrator.js`, `models/IdempotencyKey.js`, `controllers/historyController.js`, `routes/historyRoutes.js` | `pages/PublishCenter.jsx`, `pages/PublishingHistory.jsx`, `components/PublishCard.jsx`, `components/PublishConfirmDialog.jsx`, `components/ChecksList.jsx` | `publish.test.js` |
| 7 | Security, testing, deployment | `config/registration.js`, `utils/logging.js`, hardened `app.js`, `server.js`, `middleware/error.js`; `scripts/` (sample ZIP) | `public/theme-init.js`, strict CSP in `client/vercel.json` | `hardening.test.js` |

Deployment and documentation files (phase 7): `render.yaml`, `client/vercel.json`, `server/.env.example`, `client/.env.example`, `README.md`, `docs/API.md`.

Run all tests with `cd server && npm test` (needs a real MongoDB; see the README).
