import type { NextFunction, Request, Response } from "express";
import type { Filter } from "mongodb";
import { bookingsCollection, facilitiesCollection } from "../config/db";
import { statsQuerySchema } from "../schemas/stats.schema";
import type { BookingDocument, FacilityDocument } from "../types/models";
import { releaseExpiredHolds } from "../utils/booking-holds";

const PAID_STATUSES = ["advance_paid", "paid"] as const;

const getWindowStart = (days: number): Date => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return d;
};

const formatIsoDate = (d: Date): string => d.toISOString().slice(0, 10);

async function buildDashboardStats(
  scopeFilter: Filter<BookingDocument>,
  facilityScopeFilter: Filter<FacilityDocument>,
  windowDays: 7 | 30 | 90,
) {
  await releaseExpiredHolds();

  const windowStart = getWindowStart(windowDays);
  const windowMatch: Filter<BookingDocument> = {
    ...scopeFilter,
    created_at: { $gte: windowStart },
  };

  const [totalFacilities, kpiAgg, trendAgg, sportSplitAgg, topVenuesAgg] =
    await Promise.all([
      facilitiesCollection.countDocuments(facilityScopeFilter),

      bookingsCollection
        .aggregate([
          { $match: scopeFilter },
          {
            $group: {
              _id: null,
              totalBookings: { $sum: 1 },
              confirmedBookings: {
                $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
              },
              pendingBookings: {
                $sum: {
                  $cond: [
                    { $in: ["$status", ["pending", "pending_payment"]] },
                    1,
                    0,
                  ],
                },
              },
              cancelledBookings: {
                $sum: {
                  $cond: [{ $in: ["$status", ["cancelled", "expired"]] }, 1, 0],
                },
              },
              // Only verified gateway payments count as collected revenue
              totalRevenue: {
                $sum: {
                  $cond: [
                    { $in: ["$payment_status", [...PAID_STATUSES]] },
                    { $ifNull: ["$paid_amount", 0] },
                    0,
                  ],
                },
              },
              // Remaining balance due at the venue for confirmed bookings
              dueAtVenue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$status", "confirmed"] },
                        { $in: ["$payment_status", [...PAID_STATUSES]] },
                      ],
                    },
                    { $ifNull: ["$due_amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          { $match: windowMatch },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$created_at" },
              },
              bookings: { $sum: 1 },
              revenue: {
                $sum: {
                  $cond: [
                    { $in: ["$payment_status", [...PAID_STATUSES]] },
                    { $ifNull: ["$paid_amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          {
            $match: {
              ...windowMatch,
              status: { $nin: ["cancelled", "expired"] },
            },
          },
          {
            $lookup: {
              from: "facilities",
              localField: "facility_id",
              foreignField: "_id",
              as: "facilityDoc",
            },
          },
          {
            $addFields: {
              resolved_sport: {
                $ifNull: [
                  "$facility_type",
                  {
                    $ifNull: [
                      { $arrayElemAt: ["$facilityDoc.facility_type", 0] },
                      "Other",
                    ],
                  },
                ],
              },
            },
          },
          {
            $group: {
              _id: "$resolved_sport",
              count: { $sum: 1 },
              revenue: {
                $sum: {
                  $cond: [
                    { $in: ["$payment_status", [...PAID_STATUSES]] },
                    { $ifNull: ["$paid_amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { count: -1 } },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          {
            $match: {
              ...windowMatch,
              status: "confirmed",
            },
          },
          {
            $group: {
              _id: "$facility_id",
              facility_name: {
                $first: { $ifNull: ["$facility_name", "Venue"] },
              },
              bookings: { $sum: 1 },
              revenue: {
                $sum: {
                  $cond: [
                    { $in: ["$payment_status", [...PAID_STATUSES]] },
                    { $ifNull: ["$paid_amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { revenue: -1, bookings: -1 } },
          { $limit: 5 },
        ])
        .toArray(),
    ]);

  const kpi = kpiAgg[0] ?? {
    totalBookings: 0,
    confirmedBookings: 0,
    pendingBookings: 0,
    cancelledBookings: 0,
    totalRevenue: 0,
    dueAtVenue: 0,
  };

  const trendMap = new Map(
    trendAgg.map((row) => [
      String(row._id),
      { bookings: Number(row.bookings), revenue: Number(row.revenue) },
    ]),
  );

  const trend: Array<{ date: string; bookings: number; revenue: number }> = [];
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(windowStart);
    d.setUTCDate(windowStart.getUTCDate() + i);
    const key = formatIsoDate(d);
    const hit = trendMap.get(key);
    trend.push({
      date: key,
      bookings: hit?.bookings ?? 0,
      revenue: hit?.revenue ?? 0,
    });
  }

  return {
    window: windowDays,
    kpis: {
      totalFacilities,
      totalBookings: Number(kpi.totalBookings),
      confirmedBookings: Number(kpi.confirmedBookings),
      pendingBookings: Number(kpi.pendingBookings),
      cancelledBookings: Number(kpi.cancelledBookings),
      totalRevenue: Number(kpi.totalRevenue),
      dueAtVenue: Number(kpi.dueAtVenue),
    },
    trend,
    sportSplit: sportSplitAgg.map((row) => ({
      sport: String(row._id),
      count: Number(row.count),
      revenue: Number(row.revenue),
    })),
    topFacilities: topVenuesAgg.map((row) => ({
      facility_id: String(row._id),
      facility_name: String(row.facility_name),
      bookings: Number(row.bookings),
      revenue: Number(row.revenue),
    })),
  };
}

// GET /stats/admin?window=7|30|90
export const getAdminStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const parsed = statsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const windowDays = (parsed.data.window ?? 30) as 7 | 30 | 90;
    const data = await buildDashboardStats({}, {}, windowDays);

    res.status(200).json({ success: true, data });
  } catch (error: unknown) {
    next(error);
  }
};

// GET /stats/owner?window=7|30|90
export const getOwnerStats = async (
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

    const parsed = statsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query parameters.",
        errors: parsed.error.issues,
      });
      return;
    }

    const ownedFacilities = await facilitiesCollection
      .find({ owner_email: req.user.email }, { projection: { _id: 1 } })
      .toArray();

    const ownedIds = ownedFacilities.map((f) => f._id);
    const windowDays = (parsed.data.window ?? 30) as 7 | 30 | 90;

    const data = await buildDashboardStats(
      {
        $or: [
          { owner_email: req.user.email },
          { facility_id: { $in: ownedIds } },
        ],
      },
      { owner_email: req.user.email },
      windowDays,
    );

    res.status(200).json({ success: true, data });
  } catch (error: unknown) {
    next(error);
  }
};

// GET /stats/customer
export const getCustomerStats = async (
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

    await releaseExpiredHolds();

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setUTCDate(1);
    sixMonthsAgo.setUTCHours(0, 0, 0, 0);
    sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 5);

    const [summaryAgg, monthlyAgg] = await Promise.all([
      bookingsCollection
        .aggregate([
          { $match: { user_email: req.user.email } },
          {
            $group: {
              _id: null,
              totalBookings: { $sum: 1 },
              confirmedBookings: {
                $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, 1, 0] },
              },
              pendingBookings: {
                $sum: {
                  $cond: [
                    { $in: ["$status", ["pending", "pending_payment"]] },
                    1,
                    0,
                  ],
                },
              },
              totalSpent: {
                $sum: {
                  $cond: [
                    { $in: ["$payment_status", [...PAID_STATUSES]] },
                    { $ifNull: ["$paid_amount", 0] },
                    0,
                  ],
                },
              },
              dueAtVenue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$status", "confirmed"] },
                        { $in: ["$payment_status", [...PAID_STATUSES]] },
                      ],
                    },
                    { $ifNull: ["$due_amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray(),

      bookingsCollection
        .aggregate([
          {
            $match: {
              user_email: req.user.email,
              created_at: { $gte: sixMonthsAgo },
              status: { $nin: ["cancelled", "expired"] },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m", date: "$created_at" },
              },
              bookings: { $sum: 1 },
              spent: {
                $sum: {
                  $cond: [
                    { $in: ["$payment_status", [...PAID_STATUSES]] },
                    { $ifNull: ["$paid_amount", 0] },
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
    ]);

    const summary = summaryAgg[0] ?? {
      totalBookings: 0,
      confirmedBookings: 0,
      pendingBookings: 0,
      totalSpent: 0,
      dueAtVenue: 0,
    };

    const monthMap = new Map(
      monthlyAgg.map((m) => [
        String(m._id),
        { bookings: Number(m.bookings), spent: Number(m.spent) },
      ]),
    );

    const monthlyActivity: Array<{
      month: string;
      bookings: number;
      spent: number;
    }> = [];

    for (let i = 0; i < 6; i++) {
      const d = new Date(sixMonthsAgo);
      d.setUTCMonth(sixMonthsAgo.getUTCMonth() + i);
      const key = d.toISOString().slice(0, 7);
      const hit = monthMap.get(key);
      monthlyActivity.push({
        month: key,
        bookings: hit?.bookings ?? 0,
        spent: hit?.spent ?? 0,
      });
    }

    res.status(200).json({
      success: true,
      data: {
        totalBookings: Number(summary.totalBookings),
        confirmedBookings: Number(summary.confirmedBookings),
        pendingBookings: Number(summary.pendingBookings),
        totalSpent: Number(summary.totalSpent),
        dueAtVenue: Number(summary.dueAtVenue),
        monthlyActivity,
      },
    });
  } catch (error: unknown) {
    next(error);
  }
};
