import mongoose from 'mongoose';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { githubConfig, linkedinConfig } from './config/integrations.js';
import { isKeyConfigured } from './utils/crypto.js';
import app from './app.js';

// ---- Fail fast on configuration that would only break later, at the worst moment ----
const oauthConfigured = (githubConfig().clientId && githubConfig().clientSecret) || (linkedinConfig().clientId && linkedinConfig().clientSecret);
if (oauthConfigured && !isKeyConfigured()) {
  console.error('Configuration error: GitHub or LinkedIn is configured but TOKEN_ENCRYPTION_KEY is missing or invalid (32 random bytes as 64 hex characters or base64).');
  process.exit(1);
}
if (env.nodeEnv === 'production') {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) console.warn('Warning: Supabase is not configured, so uploading content will return an error.');
  if (!process.env.SERVER_URL) console.warn('Warning: SERVER_URL is not set. OAuth callback addresses will be wrong until it is.');
  if (!process.env.ALLOWED_EMAILS && process.env.REGISTRATION_OPEN !== 'true') console.warn('Registration is closed (set ALLOWED_EMAILS to allow your own account to sign up).');
  if (process.env.REGISTRATION_OPEN === 'true' && !process.env.ALLOWED_EMAILS) console.warn('Warning: registration is open to anyone who can reach this server.');
}

try {
  await connectDB();
} catch (err) {
  console.error(`Could not connect to MongoDB: ${err.message}\nCheck MONGODB_URI, and on MongoDB Atlas check that this server's IP is allowed under Network Access.`);
  process.exit(1);
}
const server = app.listen(env.port, () => console.log(`Server listening on port ${env.port} (${env.nodeEnv})`));

// ---- Shut down cleanly so a deploy never cuts a publish off halfway where it can be avoided ----
let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`${signal} received, finishing in-flight requests…`);
  setTimeout(() => process.exit(1), 25_000).unref(); // do not hang forever
  server.close(async () => {
    await mongoose.connection.close();
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => console.error('Unhandled promise rejection:', reason));
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  process.exit(1); // state is unknown; let the host restart a clean process
});
