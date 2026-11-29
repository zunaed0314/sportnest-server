import express, { type Router } from "express";
import rateLimit from "express-rate-limit";
import {
  createBooking,
  getAllBookings,
  getBookedSlots,
  getMyBookings,
  getOwnerBookings,
  updateBookingStatus,
} from "../controllers/booking.controller";
import { requireAdmin, verifyToken } from "../middleware/auth.middleware";

const router: Router = express.Router();

// Tighter rate limit for booking creation and status updates (20 requests/minute)
const bookingWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  message: {
    success: false,
    message: "Too many booking requests. Please slow down and try again.",
  },
});

// Protected booking lists (static paths kept above dynamic :param paths)
router.get("/my-bookings", verifyToken, getMyBookings);
router.get("/owner-bookings", verifyToken, getOwnerBookings);
router.get("/admin/all", verifyToken, requireAdmin, getAllBookings);

// Public availability lookup so guests can see taken slots before signing in
router.get("/booked-slots/:facilityId", getBookedSlots);

// Protected write routes (rate limit -> JWT verification -> controller)
router.post("/", bookingWriteLimiter, verifyToken, createBooking);
router.patch(
  "/:id/status",
  bookingWriteLimiter,
  verifyToken,
  updateBookingStatus,
);

export default router;
