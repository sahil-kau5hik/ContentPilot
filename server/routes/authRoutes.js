import { Router } from 'express';
import { body } from 'express-validator';
import rateLimit from 'express-rate-limit';
import { register, login, me } from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many attempts, please try again later' },
});

// Strict types first: a JSON object or array must never be coerced into a string and accepted.
// Emails are only lower-cased (no Gmail dot/plus rewriting), so what a person types is what identifies them.
const emailRule = body('email')
  .isString().withMessage('A valid email is required').bail()
  .isEmail().withMessage('A valid email is required')
  .normalizeEmail({ gmail_remove_dots: false, gmail_remove_subaddress: false, gmail_convert_googlemaildotcom: false, outlookdotcom_remove_subaddress: false, yahoo_remove_subaddress: false, icloud_remove_subaddress: false });

router.post(
  '/register',
  authLimiter,
  body('name').isString().withMessage('Name is required').bail().trim().notEmpty().withMessage('Name is required').isLength({ max: 80 }).withMessage('Name is too long'),
  emailRule,
  body('password').isString().withMessage('Password must be 8-128 characters').bail().isLength({ min: 8, max: 128 }).withMessage('Password must be 8-128 characters'),
  validate,
  register
);
router.post(
  '/login',
  authLimiter,
  emailRule,
  body('password').isString().withMessage('Password is required').bail().notEmpty().withMessage('Password is required').isLength({ max: 128 }),
  validate,
  login
);
router.get('/me', protect, me);

export default router;
