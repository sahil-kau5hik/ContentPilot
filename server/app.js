import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createRequestLogger } from './utils/logging.js';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import authRoutes from './routes/authRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import campaignRoutes from './routes/campaignRoutes.js';
import contentRoutes from './routes/contentRoutes.js';
import integrationRoutes from './routes/integrationRoutes.js';
import historyRoutes from './routes/historyRoutes.js';
import { notFound, errorHandler } from './middleware/error.js';

const app = express();

app.set('trust proxy', 1); // Render sits behind a proxy
app.use(helmet());
// Only the configured frontend origin(s) may call the API from a browser. Anything else gets no CORS headers.
app.use(cors({ origin: (origin, cb) => cb(null, !origin || env.clientUrls.includes(origin)), maxAge: 600 }));
app.use(express.json({ limit: '1mb' }));
if (env.nodeEnv !== 'test') app.use(createRequestLogger());

// Responses carry tokens, personal data and publishing state, so nothing should be cached by browsers or proxies.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

// Used by the host's health check. 503 while the database is unreachable so the platform can restart the instance.
app.get('/api/health', (_req, res) => {
  const up = mongoose.connection.readyState === 1;
  res.status(up ? 200 : 503).json({ ok: up, database: up ? 'up' : 'down' });
});
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/history', historyRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
