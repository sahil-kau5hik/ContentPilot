import api from './api.js';
import { localToday } from '../utils.js';

export const getStats = () => api.get('/dashboard/stats').then((r) => r.data);
export const getToday = () => api.get('/dashboard/today', { params: { date: localToday() } }).then((r) => r.data.items);
export const getActivity = () => api.get('/dashboard/activity').then((r) => r.data.items);
