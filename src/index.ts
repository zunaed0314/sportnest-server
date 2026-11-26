import dns from "node:dns";
dns.setServers(["8.8.8.8", "8.8.4.4"]);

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
import { env } from "./config/env";
import { connectToMongoDB } from "./config/db";

const app: Express = express();

// Security & core middleware
app.use(helmet());
app.use(
  cors({
    origin: [env.CLIENT_URL, "http://localhost:3000"],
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

export default app;

if (env.NODE_ENV !== "production") {
  app.listen(env.PORT, () => {
    console.log(`SportNest server listening on http://localhost:${env.PORT}`);
  });
}
