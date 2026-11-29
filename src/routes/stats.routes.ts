import express, { type Router } from "express";
import {
  getAdminStats,
  getCustomerStats,
  getOwnerStats,
} from "../controllers/stats.controller";
import { requireAdmin, verifyToken } from "../middleware/auth.middleware";

const router: Router = express.Router();

router.get("/admin", verifyToken, requireAdmin, getAdminStats);
router.get("/owner", verifyToken, getOwnerStats);
router.get("/customer", verifyToken, getCustomerStats);

export default router;
