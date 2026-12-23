import api from './api.js';

export const listCampaigns = () => api.get('/campaigns').then((r) => r.data.campaigns);
export const createCampaign = (payload) => api.post('/campaigns', payload).then((r) => r.data.campaign);
export const updateCampaign = (id, payload) => api.put(`/campaigns/${id}`, payload).then((r) => r.data.campaign);
export const deleteCampaign = (id) => api.delete(`/campaigns/${id}`).then((r) => r.data);
export const listContent = (id) => api.get(`/campaigns/${id}/content`).then((r) => r.data.items);
// Sends JSON when only text changed, multipart when a file is attached.
export const updateContent = (id, { text, image, pdf }) => {
  let body = { text };
  if (image || pdf) {
    body = new FormData();
    if (text !== undefined) body.append('text', text);
    if (image) body.append('image', image);
    if (pdf) body.append('pdf', pdf);
  }
  return api.put(`/content/${id}`, body).then((r) => r.data.item);
};

const zipForm = (file) => {
  const fd = new FormData();
  fd.append('file', file);
  return fd;
};
export const validateZip = (id, file) => api.post(`/campaigns/${id}/validate`, zipForm(file)).then((r) => r.data);
export const bulkUpload = (id, file, onProgress) =>
  api
    .post(`/campaigns/${id}/content/bulk`, zipForm(file), {
      onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
      timeout: 0,
    })
    .then((r) => r.data);

// Resolves with { item, result: { status, message } }. result.status is published | failed | uncertain.
export const uploadPdfToGithub = (id) => api.post(`/content/${id}/retry/github`).then((r) => r.data);

// Same shape as the GitHub upload: { item, result: { status, message } }.
export const postToLinkedin = (id) => api.post(`/content/${id}/retry/linkedin`).then((r) => r.data);
// After an "uncertain" result: outcome is 'posted' (optionally with the post's link) or 'not_posted'.
export const resolveLinkedin = (id, body) => api.post(`/content/${id}/resolve/linkedin`, body).then((r) => r.data);
