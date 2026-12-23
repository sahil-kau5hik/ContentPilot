// Read lazily so tests (and hosts that set variables late) always see current values.
export const githubConfig = () => ({
  clientId: process.env.GITHUB_CLIENT_ID || '',
  clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
  // "repo" lets ContentPilot write to private repos. Use "public_repo" if you only publish to public ones.
  scope: process.env.GITHUB_OAUTH_SCOPE || 'repo',
  apiUrl: (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, ''),
  oauthUrl: (process.env.GITHUB_OAUTH_URL || 'https://github.com').replace(/\/$/, ''),
  // Public URL of this backend, used to build the OAuth callback address.
  serverUrl: (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, ''),
});

export const linkedinConfig = () => ({
  clientId: process.env.LINKEDIN_CLIENT_ID || '',
  clientSecret: process.env.LINKEDIN_CLIENT_SECRET || '',
  // openid + profile identify the member (needed for the author URN); w_member_social allows posting.
  scope: process.env.LINKEDIN_OAUTH_SCOPE || 'openid profile w_member_social',
  oauthUrl: (process.env.LINKEDIN_OAUTH_URL || 'https://www.linkedin.com').replace(/\/$/, ''),
  apiUrl: (process.env.LINKEDIN_API_URL || 'https://api.linkedin.com').replace(/\/$/, ''),
  // LinkedIn retires each monthly API version after about a year. Bump this when it is sunset.
  apiVersion: process.env.LINKEDIN_API_VERSION || '202606',
  serverUrl: (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, ''),
});
