import api from './api.js';
import { localToday } from '../utils.js';

export const getStatus = (id) => api.get(`/content/${id}/status`).then((r) => r.data);
export const getOverdue = () => api.get('/dashboard/overdue', { params: { date: localToday() } }).then((r) => r.data.items);

// The idempotency key makes a retried request (after a timeout, say) return the first answer instead of publishing again.
export const publishDay = (id, idempotencyKey) =>
  api.post(`/content/${id}/publish`, { confirm: true }, { headers: { 'Idempotency-Key': idempotencyKey }, timeout: 0 }).then((r) => r.data);

export const getHistory = (params) => api.get('/history', { params }).then((r) => r.data);
