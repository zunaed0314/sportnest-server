import dns from "node:dns";
if (process.env.NODE_ENV !== "production") {
  dns.setServers(["8.8.8.8", "8.8.4.4"]);
}

import express, {
  type Express,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import multer from "multer";
import { env } from "./config/env";
import { connectToMongoDB } from "./config/db";
import authRoutes from "./routes/auth.routes";
import facilityRoutes from "./routes/facility.routes";
import bookingRoutes from "./routes/booking.routes";
import statsRoutes from "./routes/stats.routes";
import uploadRoutes from "./routes/upload.routes";

const app: Express = express();

// Trust Vercel's reverse proxy in production so rate limiting reads real client IPs
if (env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

const allowedOrigins = Array.from(
  new Set(
    env.NODE_ENV === "production"
      ? [env.CLIENT_URL]
      : [env.CLIENT_URL, "http://localhost:3000"],
  ),
);

// Security & core middleware
app.use(helmet());
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 100,
    message: {
      success: false,
      message: "Too many requests. Please try again later.",
    },
  }),
);

app.use(express.json());
app.use(cookieParser());

// Request logger middleware
app.use((req: Request, _res: Response, next: NextFunction): void => {
  console.log(`${req.method} ${req.url}`);
  next();
});

// Health check route (runs WITHOUT waiting on MongoDB)
app.get("/", (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    message: "SportNest server is running.",
  });
});

// Database connection middleware (runs for all API routes below)
app.use(
  async (_req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      await connectToMongoDB();
      next();
    } catch (error: unknown) {
      next(error);
    }
  },
);

// API Routes
app.use("/auth", authRoutes);
app.use("/facilities", facilityRoutes);
app.use("/bookings", bookingRoutes);
app.use("/stats", statsRoutes);
app.use("/uploads", uploadRoutes);

// 404 Not Found handler (JSON instead of Express default HTML)
app.use((_req: Request, res: Response): void => {
  res.status(404).json({
    success: false,
    message: "Route not found.",
  });
});

// Global Error Handler (Express requires all 4 parameters to recognize error middleware)
app.use(
  (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof multer.MulterError) {
      const multerMessage =
        err.code === "LIMIT_FILE_SIZE"
          ? "Each image must be under 5 MB."
          : err.code === "LIMIT_FILE_COUNT"
            ? "You can upload at most 6 images per request."
            : err.message;
      res.status(400).json({
        success: false,
        message: multerMessage,
      });
      return;
    }

    if (err instanceof SyntaxError && "status" in err && err.status === 400) {
      res.status(400).json({
        success: false,
        message: "Invalid JSON payload.",
      });
      return;
    }

    const message =
      err instanceof Error ? err.message : "Internal server error.";
    console.error("Unhandled server error:", err);

    res.status(500).json({
      success: false,
      message:
        env.NODE_ENV === "production" ? "Internal server error." : message,
    });
  },
);

export default app;

if (env.NODE_ENV !== "production") {
  app.listen(env.PORT, () => {
    console.log(`SportNest server listening on http://localhost:${env.PORT}`);
  });
}
