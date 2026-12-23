import api from './api.js';

export const listIntegrations = () => api.get('/integrations').then((r) => r.data);
export const githubConnectUrl = () => api.get('/integrations/github/connect').then((r) => r.data.url);
export const githubRepos = () => api.get('/integrations/github/repos').then((r) => r.data.repos);
export const githubBranches = (repo) => api.get(`/integrations/github/repos/${repo}/branches`).then((r) => r.data.branches);
export const disconnect = (provider) => api.delete(`/integrations/${provider}`).then((r) => r.data);
export const linkedinConnectUrl = () => api.get('/integrations/linkedin/connect').then((r) => r.data.url);
