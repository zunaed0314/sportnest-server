import type { NextFunction, Request, Response } from "express";
import { ObjectId } from "mongodb";
import SSLCommerzPayment from "sslcommerz-lts";
import { bookingsCollection, facilitiesCollection } from "../config/db";
import { env } from "../config/env";
import { releaseExpiredHolds } from "../utils/booking-holds";

const getStringParam = (value: string | string[] | undefined): string =>
  typeof value === "string" ? value : "";

const getSslClient = (): SSLCommerzPayment => {
  const storeId = process.env.SSLCZ_STORE_ID;
  const storePasswd = process.env.SSLCZ_STORE_PASSWD;
  const isLive = process.env.SSLCZ_IS_LIVE === "true";

  if (!storeId || !storePasswd) {
    throw new Error("Missing SSLCZ_STORE_ID or SSLCZ_STORE_PASSWD");
  }

  return new SSLCommerzPayment(storeId, storePasswd, isLive);
};

const getServerUrl = (): string =>
  (process.env.SERVER_URL || `http://localhost:${env.PORT}`).replace(
    /\/+$/,
    "",
  );

// Shared server-side verification used by both /success and /ipn
async function verifyAndConfirmTransaction(tranId: string, valId: string) {
  const booking = await bookingsCollection.findOne({ tran_id: tranId });
  if (!booking) return { ok: false, reason: "booking_not_found" };

  // Already confirmed (idempotent when IPN and Success both fire)
  if (
    booking.payment_status === "advance_paid" ||
    booking.payment_status === "paid"
  ) {
    return { ok: true, booking };
  }

  const sslcz = getSslClient();
  const validation = await sslcz.validate({ val_id: valId });

  const isValidStatus =
    validation.status === "VALID" || validation.status === "VALIDATED";
  const paidAmount = Number(validation.amount || 0);
  const expectedAmount = Number(booking.advance_amount ?? booking.total_price);

  if (
    !isValidStatus ||
    validation.tran_id !== tranId ||
    Math.abs(paidAmount - expectedAmount) >= 1
  ) {
    return { ok: false, reason: "validation_failed" };
  }

  const isFullPayment = paidAmount >= booking.total_price;
  const dueAmount = Math.max(0, booking.total_price - paidAmount);

  const updateResult = await bookingsCollection.updateOne(
    {
      _id: booking._id,
      payment_status: { $nin: ["advance_paid", "paid"] },
    },
    {
      $set: {
        status: "confirmed",
        payment_status: isFullPayment ? "paid" : "advance_paid",
        paid_amount: paidAmount,
        due_amount: dueAmount,
        val_id: validation.val_id || valId,
        bank_tran_id: validation.bank_tran_id ?? null,
        card_type: validation.card_type ?? null,
        paid_at: new Date(),
        updated_at: new Date(),
      },
      $unset: { hold_expires_at: "" },
    },
  );

  if (updateResult.modifiedCount > 0) {
    await facilitiesCollection.updateOne(
      { _id: booking.facility_id },
      { $inc: { booking_count: 1 } },
    );
  }

  return { ok: true, booking };
}

// POST /payments/init — Start SSLCommerz checkout for a held booking
export const initPayment = async (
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

    const { booking_id, cus_phone } = req.body as {
      booking_id?: string;
      cus_phone?: string;
    };

    if (
      !booking_id ||
      !/^[a-fA-F0-9]{24}$/.test(booking_id) ||
      !ObjectId.isValid(booking_id)
    ) {
      res.status(400).json({
        success: false,
        message: "Valid booking_id is required.",
      });
      return;
    }

    await releaseExpiredHolds();

    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(booking_id),
      user_email: req.user.email,
    });

    if (!booking) {
      res.status(404).json({
        success: false,
        message: "Booking not found.",
      });
      return;
    }

    if (booking.status !== "pending_payment") {
      res.status(400).json({
        success: false,
        message: "Booking is expired or already paid.",
      });
      return;
    }

    // SSLCommerz enforces max 30 chars on tran_id
    const tranId = `SN_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)
      .toUpperCase()}`;

    await bookingsCollection.updateOne(
      { _id: booking._id },
      { $set: { tran_id: tranId, updated_at: new Date() } },
    );

    const serverUrl = getServerUrl();
    const amountToPay = Number(booking.advance_amount ?? booking.total_price);

    const paymentData = {
      total_amount: amountToPay,
      currency: "BDT",
      tran_id: tranId,
      success_url: `${serverUrl}/payments/success/${tranId}`,
      fail_url: `${serverUrl}/payments/fail/${tranId}`,
      cancel_url: `${serverUrl}/payments/cancel/${tranId}`,
      ipn_url: `${serverUrl}/payments/ipn`,
      shipping_method: "NO",
      product_name: booking.facility_name || "Sports Venue Slot",
      product_category: "Sports Booking",
      product_profile: "non-physical-goods",
      cus_name: req.user.name || "SportNest Player",
      cus_email: req.user.email,
      cus_add1: "Dhaka",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: cus_phone || "01700000000",
    };

    const sslcz = getSslClient();
    const apiResponse = await sslcz.init(paymentData);

    if (!apiResponse?.GatewayPageURL) {
      res.status(502).json({
        success: false,
        message:
          apiResponse?.failedreason || "Failed to create SSLCommerz session.",
      });
      return;
    }

    res.status(200).json({
      success: true,
      url: apiResponse.GatewayPageURL,
      tran_id: tranId,
      advance_amount: amountToPay,
    });
  } catch (error: unknown) {
    next(error);
  }
};

// POST /payments/success/:tranId
export const paymentSuccess = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const tranId = getStringParam(req.params.tranId);
  const valId = String(req.body?.val_id || "");

  try {
    if (!tranId || !valId) {
      res.redirect(
        303,
        `${env.CLIENT_URL}/payment/fail?tranId=${encodeURIComponent(tranId)}&reason=missing_val_id`,
      );
      return;
    }

    const result = await verifyAndConfirmTransaction(tranId, valId);
    if (!result.ok) {
      res.redirect(
        303,
        `${env.CLIENT_URL}/payment/fail?tranId=${encodeURIComponent(tranId)}&reason=${result.reason}`,
      );
      return;
    }

    // 303 switches SSLCommerz's POST into a GET for Next.js App Router
    res.redirect(
      303,
      `${env.CLIENT_URL}/payment/success?tranId=${encodeURIComponent(tranId)}`,
    );
  } catch (error) {
    console.error("SSLCommerz success handler error:", error);
    res.redirect(
      303,
      `${env.CLIENT_URL}/payment/fail?tranId=${encodeURIComponent(tranId)}`,
    );
  }
};

// POST /payments/ipn
export const paymentIpn = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { tran_id, val_id, status } = req.body || {};
    if (status === "VALID" && tran_id && val_id) {
      await verifyAndConfirmTransaction(String(tran_id), String(val_id));
    }
    res.status(200).json({ received: true });
  } catch (error) {
    console.error("SSLCommerz IPN error:", error);
    res.status(500).json({ received: false });
  }
};

// POST /payments/fail/:tranId
export const paymentFail = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const tranId = getStringParam(req.params.tranId);

  try {
    if (tranId) {
      await bookingsCollection.updateOne(
        { tran_id: tranId, status: "pending_payment" },
        {
          $set: {
            status: "cancelled",
            payment_status: "failed",
            updated_at: new Date(),
          },
          $unset: { hold_expires_at: "" },
        },
      );
    }
  } catch (error) {
    console.error("SSLCommerz fail handler error:", error);
  }

  res.redirect(
    303,
    `${env.CLIENT_URL}/payment/fail?tranId=${encodeURIComponent(tranId)}`,
  );
};

// POST /payments/cancel/:tranId
export const paymentCancel = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const tranId = getStringParam(req.params.tranId);

  try {
    if (tranId) {
      await bookingsCollection.updateOne(
        { tran_id: tranId, status: "pending_payment" },
        {
          $set: {
            status: "cancelled",
            payment_status: "cancelled",
            updated_at: new Date(),
          },
          $unset: { hold_expires_at: "" },
        },
      );
    }
  } catch (error) {
    console.error("SSLCommerz cancel handler error:", error);
  }

  res.redirect(
    303,
    `${env.CLIENT_URL}/payment/cancel?tranId=${encodeURIComponent(tranId)}`,
  );
};
