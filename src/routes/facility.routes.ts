import express, { type Router } from "express";
import rateLimit from "express-rate-limit";
import {
  createFacility,
  deleteFacility,
  getFacilities,
  getFacilityById,
  getMyFacilities,
  updateFacility,
} from "../controllers/facility.controller";
import { requireAdmin, verifyToken } from "../middleware/auth.middleware";

const router: Router = express.Router();

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  message: {
    success: false,
    message: "Too many write requests. Please slow down and try again.",
  },
});

// Public browse
router.get("/", getFacilities);

// Protected admin list
router.get("/my-facilities", verifyToken, requireAdmin, getMyFacilities);

// Public single facility
router.get("/:id", getFacilityById);

// Admin-only writes
router.post("/", writeLimiter, verifyToken, requireAdmin, createFacility);
router.patch("/:id", writeLimiter, verifyToken, requireAdmin, updateFacility);
router.delete("/:id", writeLimiter, verifyToken, requireAdmin, deleteFacility);

export default router;
