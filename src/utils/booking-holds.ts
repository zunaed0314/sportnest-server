import { bookingsCollection } from "../config/db";

export const ADVANCE_RATE = 0.3; // 30% advance deposit
export const HOLD_MINUTES = 15;

export function calculateAdvanceAmount(totalPrice: number): number {
  // SSLCommerz requires a minimum transaction of 10 BDT
  const thirtyPercent = Math.round(totalPrice * ADVANCE_RATE);
  return Math.min(totalPrice, Math.max(10, thirtyPercent));
}

export async function releaseExpiredHolds(): Promise<void> {
  await bookingsCollection.updateMany(
    {
      status: "pending_payment",
      hold_expires_at: { $lte: new Date() },
    },
    {
      $set: {
        status: "expired",
        payment_status: "expired",
        updated_at: new Date(),
      },
    },
  );
}
