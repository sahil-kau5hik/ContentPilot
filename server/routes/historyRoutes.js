import { Router } from 'express';
import { query } from 'express-validator';
import { history } from '../controllers/historyController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

// A repeated parameter (?status=a&status=b) arrives as an array; filters take exactly one value.
const single = (v) => typeof v === 'string';

export const historyFilters = [
  query('platform').optional().custom(single).withMessage('platform must be a single value').bail().isIn(['linkedin', 'github']).withMessage('Unknown platform'),
  query('status').optional().custom(single).withMessage('status must be a single value').bail().isIn(['published', 'failed', 'uncertain']).withMessage('Unknown status'),
  query('campaign').optional().custom(single).withMessage('campaign must be a single value').bail().isMongoId().withMessage('Invalid campaign'),
  query('page').optional().custom(single).bail().isInt({ min: 1 }).withMessage('page must be a positive number'),
  query('limit').optional().custom(single).bail().isInt({ min: 1, max: 100 }).withMessage('limit must be between 1 and 100'),
  validate,
];

const router = Router();
router.use(protect);
router.get('/', historyFilters, history);

export default router;
