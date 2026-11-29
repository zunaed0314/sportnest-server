import express, { type Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { requireAdmin, verifyToken } from "../middleware/auth.middleware";
import { deleteImage, uploadImages } from "../controllers/upload.controller";

const router: Router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 6 },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  message: {
    success: false,
    message: "Too many uploads. Please slow down and try again.",
  },
});

router.post(
  "/",
  uploadLimiter,
  verifyToken,
  requireAdmin,
  upload.array("files", 6),
  uploadImages,
);

router.delete("/", uploadLimiter, verifyToken, requireAdmin, deleteImage);

export default router;
