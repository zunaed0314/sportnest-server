import "dotenv/config";
import dns from "node:dns";

if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";

import { env } from "./config/env";
import { connectToMongoDB } from "./config/db";
import authRoutes from "./routes/auth.routes";
import facilityRoutes from "./routes/facility.routes";
import bookingRoutes from "./routes/booking.routes";
import uploadRoutes from "./routes/upload.routes";
import statsRoutes from "./routes/stats.routes";
import paymentRoutes from "./routes/payment.routes";

const app = express();

// Required on Vercel so secure cookies and rate-limiter read X-Forwarded-* headers
app.set("trust proxy", 1);

const allowedOrigins = [env.CLIENT_URL, "http://localhost:3000"]
  .filter((origin): origin is string => Boolean(origin))
  .map((origin) => origin.replace(/\/+$/, ""));

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

app.use(
  cors({
    origin(origin, callback) {
      // Allow server-to-server calls (SSLCommerz IPN/callbacks, curl, Next.js SSR)
      if (!origin || allowedOrigins.includes(origin.replace(/\/+$/, ""))) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked origin: ${origin}`));
    },
    credentials: true,
  }),
);

app.use(cookieParser());
app.use(express.json({ limit: "1mb" }));

// Required for SSLCommerz POST form-encoded callbacks
app.use(express.urlencoded({ extended: true }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path.startsWith("/payments/"),
});

app.use(apiLimiter);

app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    service: "sportnest-server",
    status: "ok",
  });
});

app.get("/health", (_req, res) => {
  res.status(200).json({ success: true, status: "healthy" });
});

// Ensure MongoDB connection & indexes are ready on Vercel cold starts
app.use(async (_req, _res, next) => {
  try {
    await connectToMongoDB();
    next();
  } catch (error) {
    next(error);
  }
});

app.use("/auth", authRoutes);
app.use("/facilities", facilityRoutes);
app.use("/bookings", bookingRoutes);
app.use("/uploads", uploadRoutes);
app.use("/stats", statsRoutes);
app.use("/payments", paymentRoutes);

app.use((_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Unhandled Express error:", err);
  res.status(500).json({
    success: false,
    message: err.message || "Internal server error",
  });
});

if (!process.env.VERCEL) {
  connectToMongoDB()
    .then(() => {
      app.listen(env.PORT, () => {
        console.log(`SportNest server running on http://localhost:${env.PORT}`);
      });
    })
    .catch((error: unknown) => {
      console.error("Failed to start server:", error);
      process.exit(1);
    });
}

export default app;
