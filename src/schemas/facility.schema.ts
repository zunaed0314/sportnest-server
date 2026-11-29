import { z } from "zod";

export const FACILITY_TYPES = [
  "Football Turf",
  "Cricket Pitch",
  "Badminton Court",
  "Basketball Court",
  "Tennis Court",
  "Swimming Pool",
  "Indoor Arena",
  "Gym & Fitness",
] as const;

export type FacilityType = (typeof FACILITY_TYPES)[number];

export const FACILITY_AMENITIES = [
  "Floodlights",
  "Parking",
  "Locker Room",
  "Drinking Water",
  "Washroom",
  "First Aid",
  "Air Conditioning",
  "Equipment Rental",
  "Spectator Seating",
  "Wi-Fi",
] as const;

export type FacilityAmenity = (typeof FACILITY_AMENITIES)[number];

export const timeSlotRegex = /^(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})$/;

export const parseTimeSlot = (
  slot: string,
): { normalized: string; startMinutes: number; endMinutes: number } | null => {
  const match = timeSlotRegex.exec(slot);
  if (!match) return null;

  const [, startH, startM, endH, endM] = match;
  if (!startH || !startM || !endH || !endM) return null;

  const startHour = Number(startH);
  const startMin = Number(startM);
  const endHour = Number(endH);
  const endMin = Number(endM);

  const isValidStart =
    startHour >= 0 && startHour <= 23 && startMin >= 0 && startMin <= 59;
  const isValidEnd =
    (endHour >= 0 && endHour <= 23 && endMin >= 0 && endMin <= 59) ||
    (endHour === 24 && endMin === 0);

  if (!isValidStart || !isValidEnd) return null;

  return {
    normalized: `${startH}:${startM} - ${endH}:${endM}`,
    startMinutes: startHour * 60 + startMin,
    endMinutes: endHour * 60 + endMin,
  };
};

// Format + valid 24-hour clock time + end time after start time + normalized spacing
export const timeSlotSchema = z
  .string()
  .trim()
  .superRefine((slot, ctx) => {
    if (!timeSlotRegex.test(slot)) {
      ctx.addIssue({
        code: "custom",
        message:
          'Each slot must follow "HH:MM - HH:MM" format (e.g., "08:00 - 09:00").',
      });
      return;
    }

    const parsed = parseTimeSlot(slot);
    if (!parsed) {
      ctx.addIssue({
        code: "custom",
        message:
          'Invalid clock time. Use 24-hour format ("00:00" to "23:59", or "24:00" for end time).',
      });
      return;
    }

    if (parsed.endMinutes <= parsed.startMinutes) {
      ctx.addIssue({
        code: "custom",
        message: "Slot end time must be later than start time.",
      });
    }
  })
  .transform((slot) => parseTimeSlot(slot)?.normalized ?? slot);

// 1. Validates POST /facilities
export const createFacilitySchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, "Facility name must be at least 3 characters.")
    .max(100, "Facility name must be at most 100 characters."),
  facility_type: z.enum(FACILITY_TYPES),
  image: z.string().trim().url("Image must be a valid URL."),
  images: z
    .array(z.string().trim().url("Each gallery image must be a valid URL."))
    .max(6, "You can add at most 6 gallery images.")
    .optional(),
  amenities: z
    .array(z.enum(FACILITY_AMENITIES))
    .max(FACILITY_AMENITIES.length)
    .optional(),
  location: z
    .string()
    .trim()
    .min(3, "Location must be at least 3 characters.")
    .max(150, "Location must be at most 150 characters."),
  price_per_hour: z.coerce
    .number()
    .positive("Price per hour must be greater than 0.")
    .max(100000, "Price per hour is too high."),
  capacity: z.coerce
    .number()
    .int("Capacity must be a whole number.")
    .min(1, "Capacity must be at least 1 person.")
    .max(500, "Capacity must be at most 500 people."),
  available_slots: z
    .array(timeSlotSchema)
    .min(1, "Provide at least one available time slot.")
    .max(24, "You can list at most 24 time slots.")
    .refine((slots) => new Set(slots).size === slots.length, {
      message: "Duplicate time slots are not allowed.",
    }),
  description: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters.")
    .max(2000, "Description must be at most 2000 characters."),
});

// 2. Validates PATCH /facilities/:id (every field optional, at least 1 required)
export const updateFacilitySchema = createFacilitySchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update.",
  });

// Helper: turns empty query params (?min_price=) into undefined before coercing to number
const optionalPriceParam = z.preprocess(
  (val: unknown) => (val === "" ? undefined : val),
  z.coerce.number().min(0, "Price cannot be negative.").optional(),
);

// 3. Validates GET /facilities query strings
export const facilityQuerySchema = z
  .object({
    search: z.string().trim().max(100).optional(),
    facility_type: z
      .string()
      .trim()
      .optional()
      .transform((val) => {
        if (!val) return undefined;
        const items = val
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        return items.length > 0 ? items : undefined;
      })
      .pipe(z.array(z.enum(FACILITY_TYPES)).optional()),
    min_price: optionalPriceParam,
    max_price: optionalPriceParam,
    sort: z
      .enum(["newest", "price_asc", "price_desc", "popular"])
      .default("newest"),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(12),
  })
  .refine(
    (data) =>
      data.min_price === undefined ||
      data.max_price === undefined ||
      data.min_price <= data.max_price,
    {
      message: "min_price cannot be greater than max_price.",
      path: ["min_price"],
    },
  );

export type CreateFacilityInput = z.infer<typeof createFacilitySchema>;
export type UpdateFacilityInput = z.infer<typeof updateFacilitySchema>;
export type FacilityQueryInput = z.infer<typeof facilityQuerySchema>;
