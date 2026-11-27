import express, { type Router } from "express";
import {
  clearJwtCookie,
  getCurrentUser,
  issueJwtCookie,
} from "../controllers/auth.controller";
import { verifyToken } from "../middleware/auth.middleware";

const router: Router = express.Router();

router.post("/jwt", issueJwtCookie);
router.post("/logout", clearJwtCookie);
router.get("/me", verifyToken, getCurrentUser);

export default router;
