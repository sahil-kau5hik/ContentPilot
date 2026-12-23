import { Router } from 'express';
import { body, param } from 'express-validator';
import {
  createCampaign, listCampaigns, getCampaign, updateCampaign, deleteCampaign, listCampaignContent,
} from '../controllers/campaignController.js';
import { protect } from '../middleware/auth.js';
import { zipUpload, loadCampaign, uploadLimiter } from '../middleware/upload.js';
import { validateZip, bulkUpload } from '../controllers/uploadController.js';
import { campaignHistory } from '../controllers/historyController.js';
import { historyFilters } from './historyRoutes.js';
import { validate } from '../middleware/validate.js';

const router = Router();
router.use(protect);

const id = param('id').isMongoId().withMessage('Invalid id');
const dateOnly = (optional) => {
  const rule = body('startDate');
  return (optional ? rule.optional() : rule)
    .isISO8601({ strict: true, strictSeparator: true })
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('Start date must be YYYY-MM-DD');
};
const githubRules = [
  body('github').optional().isObject().withMessage('Invalid GitHub settings'),
  body('github.repo')
    .optional({ values: 'falsy' })
    .matches(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
    .withMessage('Repository must look like owner/name'),
  body('github.branch').optional().isString().trim().isLength({ max: 255 }),
  body('github.folder')
    .optional()
    .isString()
    .bail()
    .isLength({ max: 255 })
    .custom((v) => !v.split(/[\\/]/).includes('..'))
    .withMessage('Folder path cannot contain ".."'),
];
const nameRule = (optional) => {
  const r = body('name');
  return (optional ? r.optional() : r).isString().trim().notEmpty().withMessage('Name is required').isLength({ max: 120 });
};

const scheduleRules = [
  body('skipDays').optional().isInt({ min: 0, max: 30 }).withMessage('Skip days must be between 0 and 30').toInt(),
  body('publishTime')
    .optional()
    .isString().withMessage('Publish time must be HH:MM (24-hour)').bail()
    .matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/).withMessage('Publish time must be HH:MM (24-hour)'),
];

router.get('/', listCampaigns);
router.post(
  '/',
  nameRule(false),
  body('description').optional().isString().isLength({ max: 1000 }),
  dateOnly(false),
  body('durationDays').optional().isInt({ min: 1, max: 365 }).withMessage('Duration must be 1-365 days').toInt(),
  ...scheduleRules,
  ...githubRules,
  validate,
  createCampaign
);
router.get('/:id', id, validate, getCampaign);
router.put(
  '/:id',
  id,
  nameRule(true),
  body('description').optional().isString().isLength({ max: 1000 }),
  dateOnly(true),
  ...scheduleRules,
  ...githubRules,
  validate,
  updateCampaign
);
router.delete('/:id', id, validate, deleteCampaign);
router.get('/:id/content', id, validate, listCampaignContent);
router.get('/:id/history', id, ...historyFilters, campaignHistory);
router.post('/:id/validate', id, validate, loadCampaign, uploadLimiter, zipUpload, validateZip);
router.post('/:id/content/bulk', id, validate, loadCampaign, uploadLimiter, zipUpload, bulkUpload);

export default router;
