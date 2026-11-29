import type { NextFunction, Request, Response } from "express";
import { MongoServerError, ObjectId, type Filter } from "mongodb";
import { bookingsCollection, facilitiesCollection } from "../config/db";
import type { BookingDocument } from "../types/models";
import { parseTimeSlot } from "../schemas/facility.schema";
import {
  bookedSlotsQuerySchema,
  bookingQuerySchema,
  createBookingSchema,
  updateBookingStatusSchema,
} from "../schemas/booking.schema";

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

// POST /bookings — Protected booking creation with server-side pricing & double-booking protection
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

    if (facility.owner_email === req.user.email) {
      res.status(400).json({
        success: false,
        message: "You cannot book your own facility.",
      });
      return;
    }

    if (!facility.available_slots.includes(time_slot)) {
      res.status(400).json({
        success: false,
        message: "Selected time slot is not available for this facility.",
      });
      return;
    }

    const existingBooking = await bookingsCollection.findOne({
      facility_id: facilityObjectId,
      booking_date,
      time_slot,
      status: { $in: ["pending", "confirmed"] },
    });

    if (existingBooking) {
      res.status(409).json({
        success: false,
        message: "This time slot is already booked for the selected date.",
      });
      return;
    }

    const parsedSlot = parseTimeSlot(time_slot);

    if (!parsedSlot) {
      res.status(400).json({
        success: false,
        message: "Invalid time slot format.",
      });
      return;
    }

    const hours = Number(
      ((parsedSlot.endMinutes - parsedSlot.startMinutes) / 60).toFixed(2),
    );
    const totalPrice = Number((hours * facility.price_per_hour).toFixed(2));

    const newBooking: BookingDocument = {
      facility_id: facilityObjectId,
      facility_name: facility.name,
      user_email: req.user.email,
      booking_date,
      time_slot,
      hours,
      total_price: totalPrice,
      status: "pending",
      created_at: new Date(),
    };

    const result = await bookingsCollection.insertOne(newBooking);

    await facilitiesCollection.updateOne(
      { _id: facilityObjectId },
      { $inc: { booking_count: 1 } },
    );

    res.status(201).json({
      success: true,
      message: "Booking created successfully.",
      data: {
        _id: result.insertedId,
        ...newBooking,
      },
    });
  } catch (error: unknown) {
    // Catches race-condition collisions enforced by the unique_active_booking_slot index
    if (error instanceof MongoServerError && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: "This time slot is already booked for the selected date.",
      });
      return;
    }

    next(error);
  }
};

// GET /bookings/my-bookings — Protected list of bookings made by the logged-in user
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

    const parsed = bookingQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const { status, page, limit } = parsed.data;
    const filter: Filter<BookingDocument> = {
      user_email: req.user.email,
    };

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
  } catch (error: unknown) {
    next(error);
  }
};

// GET /bookings/owner-bookings — Protected list of bookings across facilities owned by the user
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

    const parsed = bookingQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const { status, page, limit } = parsed.data;

    const ownedFacilities = await facilitiesCollection
      .find<{
        _id: ObjectId;
      }>({ owner_email: req.user.email }, { projection: { _id: 1 } })
      .toArray();

    if (ownedFacilities.length === 0) {
      res.status(200).json({
        success: true,
        data: [],
        pagination: {
          total: 0,
          page,
          limit,
          totalPages: 0,
        },
      });
      return;
    }

    const facilityIds = ownedFacilities.map((facility) => facility._id);
    const filter: Filter<BookingDocument> = {
      facility_id: { $in: facilityIds },
    };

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
  } catch (error: unknown) {
    next(error);
  }
};

// GET /bookings/admin/all — Admin-only paginated list of all platform bookings
export const getAllBookings = async (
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

    if (req.user.role !== "admin") {
      res.status(403).json({
        success: false,
        message: "Admin privileges required.",
      });
      return;
    }

    const parsed = bookingQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const { status, page, limit } = parsed.data;
    const filter: Filter<BookingDocument> = {};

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
  } catch (error: unknown) {
    next(error);
  }
};

// GET /bookings/booked-slots/:facilityId?booking_date=YYYY-MM-DD — Public active slots lookup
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
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const bookedDocs = await bookingsCollection
      .find<Pick<BookingDocument, "time_slot">>(
        {
          facility_id: facilityObjectId,
          booking_date: parsed.data.booking_date,
          status: { $in: ["pending", "confirmed"] },
        },
        { projection: { time_slot: 1, _id: 0 } },
      )
      .toArray();

    const bookedSlots = bookedDocs.map((doc) => doc.time_slot);

    res.status(200).json({
      success: true,
      data: bookedSlots,
    });
  } catch (error: unknown) {
    next(error);
  }
};

// PATCH /bookings/:id/status — Protected status transition (owner/admin confirms; booker/owner/admin cancels)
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

    const { status } = parsed.data;

    const booking = await bookingsCollection.findOne({ _id: bookingObjectId });

    if (!booking) {
      res.status(404).json({
        success: false,
        message: "Booking not found.",
      });
      return;
    }

    const facility = await facilitiesCollection.findOne({
      _id: booking.facility_id,
    });

    const isBooker = booking.user_email === req.user.email;
    const isOwner =
      facility !== null && facility.owner_email === req.user.email;
    const isAdmin = req.user.role === "admin";

    if (status === "confirmed" && !isOwner && !isAdmin) {
      res.status(403).json({
        success: false,
        message: "Only the facility owner or an admin can confirm a booking.",
      });
      return;
    }

    if (status === "cancelled" && !isBooker && !isOwner && !isAdmin) {
      res.status(403).json({
        success: false,
        message: "You are not authorized to cancel this booking.",
      });
      return;
    }

    if (booking.status === "cancelled") {
      res.status(400).json({
        success: false,
        message: "Cancelled bookings cannot be modified.",
      });
      return;
    }

    if (booking.status === status) {
      res.status(400).json({
        success: false,
        message: `Booking is already ${status}.`,
      });
      return;
    }

    // Optimistic concurrency guard: only succeeds if status hasn't changed mid-request
    const updated = await bookingsCollection.findOneAndUpdate(
      { _id: bookingObjectId, status: booking.status },
      { $set: { status } },
      { returnDocument: "after" },
    );

    if (!updated) {
      res.status(409).json({
        success: false,
        message:
          "Booking status was already modified. Please refresh and try again.",
      });
      return;
    }

    if (status === "cancelled") {
      await facilitiesCollection.updateOne(
        { _id: booking.facility_id, booking_count: { $gt: 0 } },
        { $inc: { booking_count: -1 } },
      );
    }

    res.status(200).json({
      success: true,
      message: `Booking ${status} successfully.`,
      data: updated,
    });
  } catch (error: unknown) {
    next(error);
  }
};
