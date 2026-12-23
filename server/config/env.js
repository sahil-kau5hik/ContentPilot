import dotenv from 'dotenv';
dotenv.config();

const isProd = process.env.NODE_ENV === 'production';
const fail = (msg) => {
  console.error(`Configuration error: ${msg}`);
  process.exit(1);
};

for (const k of ['MONGODB_URI', 'JWT_SECRET']) if (!process.env[k]) fail(`missing required environment variable ${k}`);
if (process.env.JWT_SECRET.length < 32) fail('JWT_SECRET must be at least 32 characters.');
// In production the frontend address is what CORS allows and where OAuth returns the user, so it must be explicit.
if (isProd && !process.env.CLIENT_URL) fail('CLIENT_URL must be set in production (your frontend address).');

// CLIENT_URL may list several origins separated by commas (for example a production and a preview address).
const clientUrls = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrls,
  clientUrl: clientUrls[0], // where OAuth flows send the user back to
};
