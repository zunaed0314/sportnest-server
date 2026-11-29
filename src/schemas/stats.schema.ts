import { z } from "zod";

const optionalWindow = z.preprocess(
  (val: unknown) => (val === "" || val === undefined ? undefined : val),
  z.coerce
    .number()
    .int()
    .refine((v) => [7, 30, 90].includes(v), {
      message: "window must be 7, 30, or 90 (days).",
    })
    .optional(),
);

export const statsQuerySchema = z.object({
  window: optionalWindow,
});

export type StatsQueryInput = z.infer<typeof statsQuerySchema>;
