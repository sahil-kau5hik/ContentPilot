import { Router } from 'express';
import { body, param } from 'express-validator';
import { getContent, updateContent, publishGithubFile, publishLinkedinPost, resolveLinkedinPost, getStatus, publishDayHandler } from '../controllers/contentController.js';
import { protect } from '../middleware/auth.js';
import { dayUpload, loadContent, uploadLimiter } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';

const router = Router();
router.use(protect);

const id = param('id').isMongoId().withMessage('Invalid id');

router.get('/:id', id, validate, getContent);
router.put(
  '/:id',
  id,
  validate,
  loadContent,
  uploadLimiter,
  dayUpload,
  body('text').optional().isString().withMessage('Text must be a string').isLength({ max: 3000 }).withMessage('LinkedIn posts are limited to 3000 characters'),
  validate,
  updateContent
);

// Uploads (or retries) this day's PDF to GitHub. Manual only: nothing calls this automatically.
router.post('/:id/retry/github', id, validate, uploadLimiter, publishGithubFile);

router.get('/:id/status', id, validate, getStatus);
router.post(
  '/:id/publish',
  id,
  body('confirm').custom((v) => v === true).withMessage('Publishing needs explicit confirmation (confirm: true)'),
  validate,
  uploadLimiter,
  publishDayHandler
);
router.post('/:id/retry/linkedin', id, validate, uploadLimiter, publishLinkedinPost);
router.post(
  '/:id/resolve/linkedin',
  id,
  body('outcome').isIn(['posted', 'not_posted']).withMessage('outcome must be "posted" or "not_posted"'),
  body('postUrl')
    .optional({ values: 'falsy' })
    .isURL({ protocols: ['https'], require_protocol: true, host_whitelist: ['www.linkedin.com', 'linkedin.com'] })
    .withMessage('The post link must be an https://www.linkedin.com/ address'),
  validate,
  resolveLinkedinPost
);

export default router;
