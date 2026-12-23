import multer from 'multer';
import rateLimit from 'express-rate-limit';
import Campaign from '../models/Campaign.js';
import DailyContent from '../models/DailyContent.js';
import { LIMITS } from '../services/limits.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const memory = multer.memoryStorage();

export const zipUpload = multer({ storage: memory, limits: { fileSize: LIMITS.zipBytes, files: 1 } }).single('file');

export const dayUpload = multer({
  storage: memory,
  limits: { fileSize: LIMITS.pdfBytes, files: 2 },
}).fields([{ name: 'image', maxCount: 1 }, { name: 'pdf', maxCount: 1 }]);

export const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many uploads, please try again later' },
});

// Ownership is checked before multer buffers anything into memory.
export const loadCampaign = asyncHandler(async (req, _res, next) => {
  req.campaign = await Campaign.findOne({ _id: req.params.id, userId: req.user._id });
  if (!req.campaign) throw new AppError('Campaign not found', 404);
  next();
});

export const loadContent = asyncHandler(async (req, _res, next) => {
  req.content = await DailyContent.findOne({ _id: req.params.id, userId: req.user._id });
  if (!req.content) throw new AppError('Content not found', 404);
  next();
});
