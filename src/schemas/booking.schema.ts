import { z } from "zod";
import type { BookingStatus } from "../types/models";
import { timeSlotSchema } from "./facility.schema";

export const BOOKING_STATUSES = [
  "pending_payment",
  "pending",
  "confirmed",
  "cancelled",
  "expired",
] as const satisfies readonly BookingStatus[];

export const UPDATABLE_BOOKING_STATUSES = [
  "confirmed",
  "cancelled",
] as const satisfies readonly BookingStatus[];

const objectIdRegex = /^[a-fA-F0-9]{24}$/;
const isoDateRegex = /^(\d{4})-(\d{2})-(\d{2})$/;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

const isValidCalendarDate = (value: string): boolean => {
  const match = isoDateRegex.exec(value);
  if (!match) return false;

  const [, yearStr, monthStr, dayStr] = match;
  if (!yearStr || !monthStr || !dayStr) return false;

  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const getTodayDhakaDateString = (): string => {
  return new Date(Date.now() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
};

const calendarDateSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!isoDateRegex.test(value)) {
      ctx.addIssue({
        code: "custom",
        message: 'Booking date must follow "YYYY-MM-DD" format.',
      });
      return;
    }

    if (!isValidCalendarDate(value)) {
      ctx.addIssue({
        code: "custom",
        message: "Booking date is not a valid calendar date.",
      });
    }
  });

export const createBookingSchema = z.object({
  facility_id: z
    .string()
    .trim()
    .regex(objectIdRegex, "Invalid facility ID format."),
  booking_date: calendarDateSchema.refine(
    (date) => date >= getTodayDhakaDateString(),
    {
      message: "Booking date cannot be in the past.",
    },
  ),
  time_slot: timeSlotSchema,
});

export const updateBookingStatusSchema = z.object({
  status: z.enum(UPDATABLE_BOOKING_STATUSES),
});

const optionalStatusParam = z.preprocess(
  (val: unknown) => (val === "" ? undefined : val),
  z.enum(BOOKING_STATUSES).optional(),
);

export const bookingQuerySchema = z.object({
  status: optionalStatusParam,
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const bookedSlotsQuerySchema = z.object({
  booking_date: calendarDateSchema,
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type UpdateBookingStatusInput = z.infer<
  typeof updateBookingStatusSchema
>;
export type BookingQueryInput = z.infer<typeof bookingQuerySchema>;
export type BookedSlotsQueryInput = z.infer<typeof bookedSlotsQuerySchema>;