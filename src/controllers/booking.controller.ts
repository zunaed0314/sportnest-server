import type { NextFunction, Request, Response } from "express";
import { ObjectId, type Filter } from "mongodb";
import { bookingsCollection, facilitiesCollection } from "../config/db";
import {
  bookedSlotsQuerySchema,
  bookingQuerySchema,
  createBookingSchema,
  updateBookingStatusSchema,
} from "../schemas/booking.schema";
import { parseTimeSlot } from "../schemas/facility.schema";
import type { BookingDocument, BookingStatus } from "../types/models";
import {
  calculateAdvanceAmount,
  HOLD_MINUTES,
  releaseExpiredHolds,
} from "../utils/booking-holds";

const ACTIVE_SLOT_STATUSES: BookingStatus[] = [
  "pending_payment",
  "pending",
  "confirmed",
];

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

const parseObjectId = (
  rawId: string | string[] | undefined,
): ObjectId | null => {
  if (
    typeof rawId !== "string" ||
    !/^[a-fA-F0-9]{24}$/.test(rawId) ||
    !ObjectId.isValid(rawId)
  ) {
    return null;
  }
  return new ObjectId(rawId);
};

// POST /bookings — Creates a 15-minute unpaid hold with 30% server-calculated advance
export const createBooking = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const parsed = createBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Validation failed.",
        errors: parsed.error.issues,
      });
      return;
    }

    const { facility_id, booking_date, time_slot } = parsed.data;
    const facilityObjectId = parseObjectId(facility_id);

    if (!facilityObjectId) {
      res.status(400).json({
        success: false,
        message: "Invalid facility ID format.",
      });
      return;
    }

    const parsedSlot = parseTimeSlot(time_slot);
    const dhakaNow = new Date(Date.now() + DHAKA_OFFSET_MS);
    const dhakaToday = dhakaNow.toISOString().slice(0, 10);
    const dhakaMinutes = dhakaNow.getUTCHours() * 60 + dhakaNow.getUTCMinutes();

    if (
      booking_date === dhakaToday &&
      parsedSlot &&
      parsedSlot.startMinutes <= dhakaMinutes
    ) {
      res.status(400).json({
        success: false,
        message: "This time slot has already started or passed for today.",
      });
      return;
    }

    await releaseExpiredHolds();

    const facility = await facilitiesCollection.findOne({
      _id: facilityObjectId,
    });

    if (!facility) {
      res.status(404).json({
        success: false,
        message: "Facility not found.",
      });
      return;
    }

    if (!facility.available_slots.includes(time_slot)) {
      res.status(400).json({
        success: false,
        message: "Selected time slot is not offered by this facility.",
      });
      return;
    }

    const existing = await bookingsCollection.findOne({
      facility_id: facilityObjectId,
      booking_date,
      time_slot,
      status: { $in: ACTIVE_SLOT_STATUSES },
    });

    if (existing) {
      res.status(409).json({
        success: false,
        message: "This time slot is already booked or held for payment.",
      });
      return;
    }

    const hours = parsedSlot
      ? Number(
          ((parsedSlot.endMinutes - parsedSlot.startMinutes) / 60).toFixed(2),
        )
      : 1;

    const total_price = Math.max(
      10,
      Math.round(facility.price_per_hour * hours),
    );
    const advance_amount = calculateAdvanceAmount(total_price);

    const now = new Date();
    const newBooking: BookingDocument = {
      facility_id: facilityObjectId,
      facility_name: facility.name,
      facility_type: facility.facility_type,
      owner_email: facility.owner_email,
      user_email: req.user.email,
      user_name: req.user.name ?? req.user.email.split("@")[0],
      booking_date,
      time_slot,
      hours,
      total_price,
      advance_amount,
      paid_amount: 0,
      due_amount: total_price,
      status: "pending_payment",
      payment_status: "unpaid",
      hold_expires_at: new Date(now.getTime() + HOLD_MINUTES * 60 * 1000),
      created_at: now,
      updated_at: now,
    };

    const result = await bookingsCollection.insertOne(newBooking);

    res.status(201).json({
      success: true,
      message:
        "Booking hold created. Complete advance payment within 15 minutes.",
      data: {
        _id: result.insertedId,
        ...newBooking,
      },
    });
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      res.status(409).json({
        success: false,
        message: "This time slot was just booked by another player.",
      });
      return;
    }

    next(error);
  }
};

// GET /bookings/booked-slots/:facilityId?booking_date=YYYY-MM-DD
export const getBookedSlots = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const facilityObjectId = parseObjectId(req.params.facilityId);
    if (!facilityObjectId) {
      res.status(400).json({
        success: false,
        message: "Invalid facility ID format.",
      });
      return;
    }

    const parsed = bookedSlotsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid booking_date parameter.",
        errors: parsed.error.issues,
      });
      return;
    }

    await releaseExpiredHolds();

    const activeBookings = await bookingsCollection
      .find(
        {
          facility_id: facilityObjectId,
          booking_date: parsed.data.booking_date,
          status: { $in: ACTIVE_SLOT_STATUSES },
        },
        { projection: { time_slot: 1, _id: 0 } },
      )
      .toArray();

    res.status(200).json({
      success: true,
      data: activeBookings.map((b) => b.time_slot),
    });
  } catch (error: unknown) {
    next(error);
  }
};

const listBookingsPaginated = async (
  baseFilter: Filter<BookingDocument>,
  req: Request,
  res: Response,
): Promise<void> => {
  const parsed = bookingQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Invalid query parameters.",
      errors: parsed.error.issues,
    });
    return;
  }

  await releaseExpiredHolds();

  const { status, page, limit } = parsed.data;
  const filter: Filter<BookingDocument> = { ...baseFilter };

  if (status) {
    filter.status = status;
  }

  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    bookingsCollection
      .find(filter)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    bookingsCollection.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    data: bookings,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  });
};

// GET /bookings/my-bookings
export const getMyBookings = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    await listBookingsPaginated({ user_email: req.user.email }, req, res);
  } catch (error: unknown) {
    next(error);
  }
};

// GET /bookings/owner-bookings
export const getOwnerBookings = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const ownedFacilities = await facilitiesCollection
      .find({ owner_email: req.user.email }, { projection: { _id: 1 } })
      .toArray();

    const ownedIds = ownedFacilities.map((f) => f._id);

    await listBookingsPaginated(
      {
        $or: [
          { owner_email: req.user.email },
          { facility_id: { $in: ownedIds } },
        ],
      },
      req,
      res,
    );
  } catch (error: unknown) {
    next(error);
  }
};

// GET /bookings/admin/all
export const getAllBookings = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await listBookingsPaginated({}, req, res);
  } catch (error: unknown) {
    next(error);
  }
};

// PATCH /bookings/:id/status
export const updateBookingStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const bookingObjectId = parseObjectId(req.params.id);
    if (!bookingObjectId) {
      res.status(400).json({
        success: false,
        message: "Invalid booking ID format.",
      });
      return;
    }

    const parsed = updateBookingStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Validation failed.",
        errors: parsed.error.issues,
      });
      return;
    }

    await releaseExpiredHolds();

    const booking = await bookingsCollection.findOne({ _id: bookingObjectId });
    if (!booking) {
      res.status(404).json({
        success: false,
        message: "Booking not found.",
      });
      return;
    }

    if (booking.status === "cancelled" || booking.status === "expired") {
      res.status(400).json({
        success: false,
        message: `Cannot change status of a ${booking.status} booking.`,
      });
      return;
    }

    let ownerEmail = booking.owner_email;
    if (!ownerEmail) {
      const facility = await facilitiesCollection.findOne(
        { _id: booking.facility_id },
        { projection: { owner_email: 1 } },
      );
      ownerEmail = facility?.owner_email;
    }

    const isAdmin = req.user.role === "admin";
    const isOwner = ownerEmail === req.user.email;
    const isCustomer = booking.user_email === req.user.email;
    const nextStatus = parsed.data.status;

    if (nextStatus === "confirmed" && !isAdmin && !isOwner) {
      res.status(403).json({
        success: false,
        message: "Only admins or venue owners can confirm bookings.",
      });
      return;
    }

    if (nextStatus === "cancelled" && !isAdmin && !isOwner && !isCustomer) {
      res.status(403).json({
        success: false,
        message: "You are not authorized to cancel this booking.",
      });
      return;
    }

    const updateSet: Partial<BookingDocument> = {
      status: nextStatus,
      updated_at: new Date(),
    };

    if (nextStatus === "cancelled" && booking.payment_status === "unpaid") {
      updateSet.payment_status = "cancelled";
    }

    const updated = await bookingsCollection.findOneAndUpdate(
      { _id: booking._id },
      {
        $set: updateSet,
        $unset: { hold_expires_at: "" },
      },
      { returnDocument: "after" },
    );

    if (booking.status !== "confirmed" && nextStatus === "confirmed") {
      await facilitiesCollection.updateOne(
        { _id: booking.facility_id },
        { $inc: { booking_count: 1 } },
      );
    } else if (booking.status === "confirmed" && nextStatus === "cancelled") {
      await facilitiesCollection.updateOne(
        { _id: booking.facility_id, booking_count: { $gt: 0 } },
        { $inc: { booking_count: -1 } },
      );
    }

    res.status(200).json({
      success: true,
      message: `Booking ${nextStatus} successfully.`,
      data: updated,
    });
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      res.status(409).json({
        success: false,
        message: "This time slot is already booked by another player.",
      });
      return;
    }

    next(error);
  }
};