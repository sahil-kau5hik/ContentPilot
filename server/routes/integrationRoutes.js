import { Router } from 'express';
import { param } from 'express-validator';
import {
  listIntegrations, githubConnect, githubCallback, githubRepos, githubBranches, disconnect, linkedinConnect, linkedinCallback,
} from '../controllers/integrationController.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

// The callback is reached by GitHub redirecting the browser, so it cannot use the Authorization header.
// It is authenticated by the signed `state` value instead.
router.get('/github/callback', githubCallback);
router.get('/linkedin/callback', linkedinCallback);

router.use(protect);
router.get('/', listIntegrations);
router.get('/github/connect', githubConnect);
router.get('/linkedin/connect', linkedinConnect);
router.get('/github/repos', githubRepos);
router.get(
  '/github/repos/:owner/:repo/branches',
  param('owner').matches(/^[A-Za-z0-9_.-]+$/),
  param('repo').matches(/^[A-Za-z0-9_.-]+$/),
  validate,
  githubBranches
);
router.delete('/:provider', param('provider').isIn(['github', 'linkedin']).withMessage('Unknown provider'), validate, disconnect);

export default router;
