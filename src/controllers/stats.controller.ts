import type { NextFunction, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { bookingsCollection, facilitiesCollection } from "../config/db";
import { statsQuerySchema } from "../schemas/stats.schema";

const getWindowStart = (days: number): Date => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

// GET /stats/admin — platform-wide KPIs, trend, sport split, top venues
export const getAdminStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user || req.user.role !== "admin") {
      res
        .status(403)
        .json({ success: false, message: "Admin privileges required." });
      return;
    }

    const parsed = statsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query.",
        errors: parsed.error.issues,
      });
      return;
    }

    const windowDays = parsed.data.window ?? 30;
    const windowStart = getWindowStart(windowDays);

    const [
      totalRevenueAgg,
      pendingAgg,
      confirmedAgg,
      activeVenues,
      totalBookingsAgg,
    ] = await Promise.all([
      bookingsCollection
        .aggregate<{
          total: number;
        }>([
          {
            $match: {
              status: { $in: ["confirmed", "pending"] },
              created_at: { $gte: windowStart },
            },
          },
          { $group: { _id: null, total: { $sum: "$total_price" } } },
        ])
        .toArray(),
      bookingsCollection.countDocuments({ status: "pending" }),
      bookingsCollection.countDocuments({
        status: "confirmed",
        created_at: { $gte: windowStart },
      }),
      facilitiesCollection.countDocuments({}),
      bookingsCollection.countDocuments({ created_at: { $gte: windowStart } }),
    ]);

    const trendAgg = await bookingsCollection
      .aggregate<{
        _id: string;
        bookings: number;
        revenue: number;
      }>([
        { $match: { created_at: { $gte: windowStart } } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$created_at",
                timezone: "UTC",
              },
            },
            bookings: { $sum: 1 },
            revenue: {
              $sum: {
                $cond: [
                  { $in: ["$status", ["confirmed", "pending"]] },
                  "$total_price",
                  0,
                ],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .toArray();

    const trendMap = new Map(trendAgg.map((r) => [r._id, r]));
    const trend: Array<{ date: string; bookings: number; revenue: number }> =
      [];
    for (let i = windowDays - 1; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const key = isoDay(d);
      const row = trendMap.get(key);
      trend.push({
        date: key,
        bookings: row?.bookings ?? 0,
        revenue: row?.revenue ?? 0,
      });
    }

    const sportAgg = await bookingsCollection
      .aggregate<{ _id: string; count: number; revenue: number }>([
        { $match: { created_at: { $gte: windowStart } } },
        {
          $lookup: {
            from: "facilities",
            localField: "facility_id",
            foreignField: "_id",
            as: "facility",
          },
        },
        { $unwind: "$facility" },
        {
          $group: {
            _id: "$facility.facility_type",
            count: { $sum: 1 },
            revenue: {
              $sum: {
                $cond: [
                  { $in: ["$status", ["confirmed", "pending"]] },
                  "$total_price",
                  0,
                ],
              },
            },
          },
        },
        { $sort: { count: -1 } },
      ])
      .toArray();

    const topVenuesAgg = await bookingsCollection
      .aggregate<{
        _id: ObjectId;
        name: string;
        bookings: number;
        revenue: number;
      }>([
        { $match: { created_at: { $gte: windowStart } } },
        {
          $group: {
            _id: "$facility_id",
            name: { $first: "$facility_name" },
            bookings: { $sum: 1 },
            revenue: {
              $sum: {
                $cond: [
                  { $in: ["$status", ["confirmed", "pending"]] },
                  "$total_price",
                  0,
                ],
              },
            },
          },
        },
        { $sort: { bookings: -1 } },
        { $limit: 5 },
      ])
      .toArray();

    res.status(200).json({
      success: true,
      data: {
        window: windowDays,
        kpis: {
          totalRevenue: totalRevenueAgg[0]?.total ?? 0,
          pendingApprovals: pendingAgg,
          confirmedBookings: confirmedAgg,
          activeVenues,
          totalBookings: totalBookingsAgg,
        },
        trend,
        bySport: sportAgg.map((r) => ({
          sport: r._id,
          count: r.count,
          revenue: r.revenue,
        })),
        topVenues: topVenuesAgg.map((r) => ({
          facility_id: r._id.toString(),
          name: r.name,
          bookings: r.bookings,
          revenue: r.revenue,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
};

// GET /stats/owner — the logged-in user's owned-facility performance
export const getOwnerStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res
        .status(401)
        .json({ success: false, message: "Authentication required." });
      return;
    }

    const parsed = statsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid query.",
        errors: parsed.error.issues,
      });
      return;
    }

    const windowDays = parsed.data.window ?? 30;
    const windowStart = getWindowStart(windowDays);

    const ownedIds = await facilitiesCollection
      .find<{
        _id: ObjectId;
      }>({ owner_email: req.user.email }, { projection: { _id: 1 } })
      .toArray();

    if (ownedIds.length === 0) {
      res.status(200).json({
        success: true,
        data: {
          window: windowDays,
          kpis: {
            totalRevenue: 0,
            confirmedBookings: 0,
            pendingBookings: 0,
            totalFacilities: 0,
          },
          topFacilities: [],
        },
      });
      return;
    }

    const ids = ownedIds.map((f) => f._id);

    const [revenueAgg, confirmed, pending, topAgg] = await Promise.all([
      bookingsCollection
        .aggregate<{ total: number }>([
          {
            $match: {
              facility_id: { $in: ids },
              status: { $in: ["confirmed", "pending"] },
              created_at: { $gte: windowStart },
            },
          },
          { $group: { _id: null, total: { $sum: "$total_price" } } },
        ])
        .toArray(),
      bookingsCollection.countDocuments({
        facility_id: { $in: ids },
        status: "confirmed",
        created_at: { $gte: windowStart },
      }),
      bookingsCollection.countDocuments({
        facility_id: { $in: ids },
        status: "pending",
      }),
      bookingsCollection
        .aggregate<{
          _id: ObjectId;
          name: string;
          bookings: number;
          revenue: number;
        }>([
          {
            $match: {
              facility_id: { $in: ids },
              created_at: { $gte: windowStart },
            },
          },
          {
            $group: {
              _id: "$facility_id",
              name: { $first: "$facility_name" },
              bookings: { $sum: 1 },
              revenue: {
                $sum: {
                  $cond: [
                    { $in: ["$status", ["confirmed", "pending"]] },
                    "$total_price",
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { revenue: -1 } },
          { $limit: 5 },
        ])
        .toArray(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        window: windowDays,
        kpis: {
          totalRevenue: revenueAgg[0]?.total ?? 0,
          confirmedBookings: confirmed,
          pendingBookings: pending,
          totalFacilities: ids.length,
        },
        topFacilities: topAgg.map((r) => ({
          facility_id: r._id.toString(),
          name: r.name,
          bookings: r.bookings,
          revenue: r.revenue,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
};

// GET /stats/customer — the logged-in user's own booking summary
export const getCustomerStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) {
      res
        .status(401)
        .json({ success: false, message: "Authentication required." });
      return;
    }

    const email = req.user.email;
    const today = new Date().toISOString().slice(0, 10);

    const [upcomingAgg, allAgg, monthlyAgg] = await Promise.all([
      bookingsCollection.countDocuments({
        user_email: email,
        status: "confirmed",
        booking_date: { $gte: today },
      }),
      bookingsCollection
        .aggregate<{ hours: number; spent: number; totalBookings: number }>([
          { $match: { user_email: email } },
          {
            $group: {
              _id: null,
              hours: {
                $sum: {
                  $cond: [{ $eq: ["$status", "confirmed"] }, "$hours", 0],
                },
              },
              spent: {
                $sum: {
                  $cond: [{ $eq: ["$status", "confirmed"] }, "$total_price", 0],
                },
              },
              totalBookings: { $sum: 1 },
            },
          },
        ])
        .toArray(),
      // Latest 6 months of non-cancelled booking activity
      bookingsCollection
        .aggregate<{ _id: string; count: number; spent: number }>([
          { $match: { user_email: email, status: { $ne: "cancelled" } } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m",
                  date: "$created_at",
                  timezone: "UTC",
                },
              },
              count: { $sum: 1 },
              spent: {
                $sum: {
                  $cond: [{ $eq: ["$status", "confirmed"] }, "$total_price", 0],
                },
              },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 6 },
        ])
        .toArray(),
    ]);

    const totals = allAgg[0] ?? { hours: 0, spent: 0, totalBookings: 0 };

    res.status(200).json({
      success: true,
      data: {
        kpis: {
          upcomingMatches: upcomingAgg,
          totalHoursPlayed: Number(totals.hours.toFixed(2)),
          totalSpent: Number(totals.spent.toFixed(2)),
          totalBookings: totals.totalBookings,
        },
        monthlyActivity: monthlyAgg.reverse().map((r) => ({
          month: r._id,
          count: r.count,
          spent: r.spent,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
};
