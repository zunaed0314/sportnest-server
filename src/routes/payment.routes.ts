import express, { type Router } from "express";
import { verifyToken } from "../middleware/auth.middleware";
import {
  initPayment,
  paymentCancel,
  paymentFail,
  paymentIpn,
  paymentSuccess,
} from "../controllers/payment.controller";

const router: Router = express.Router();

// Logged-in customer starts checkout
router.post("/init", verifyToken, initPayment);

// SSLCommerz server callbacks (must stay public — SSLCommerz sends no auth cookie)
router.post("/success/:tranId", paymentSuccess);
router.post("/fail/:tranId", paymentFail);
router.post("/cancel/:tranId", paymentCancel);
router.post("/ipn", paymentIpn);

export default router;
