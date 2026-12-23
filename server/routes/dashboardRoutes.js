import { Router } from 'express';
import { stats, today, activity, overdue } from '../controllers/dashboardController.js';
import { protect } from '../middleware/auth.js';

const router = Router();
router.use(protect);
router.get('/stats', stats);
router.get('/today', today);
router.get('/activity', activity);
router.get('/overdue', overdue);

export default router;
