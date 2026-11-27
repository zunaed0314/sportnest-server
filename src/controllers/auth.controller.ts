import type { CookieOptions, Request, Response } from "express";
import { env } from "../config/env";
import {
  AUTH_COOKIE_NAME,
  signCookieToken,
  verifyBetterAuthToken,
} from "../middleware/auth.middleware";

const getCookieOptions = (): CookieOptions => {
  const isProduction = env.NODE_ENV === "production";

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: "/",
  };
};

// POST /auth/jwt — Exchange Better Auth Bearer token for an HttpOnly cookie
export const issueJwtCookie = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];

    if (!bearerToken) {
      res.status(401).json({
        success: false,
        message: "Better Auth token is required.",
      });
      return;
    }

    const user = await verifyBetterAuthToken(bearerToken);

    if (!user) {
      res.status(401).json({
        success: false,
        message: "Invalid Better Auth token.",
      });
      return;
    }

    const cookieToken = await signCookieToken(user);

    res.cookie(AUTH_COOKIE_NAME, cookieToken, getCookieOptions());

    res.status(200).json({
      success: true,
      message: "Authentication cookie set successfully.",
      user,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("Failed to issue JWT cookie:", message);

    res.status(401).json({
      success: false,
      message: "Invalid or expired Better Auth token.",
    });
  }
};

// POST /auth/logout — Clear the HttpOnly JWT cookie
export const clearJwtCookie = (_req: Request, res: Response): void => {
  const { maxAge: _maxAge, ...clearOptions } = getCookieOptions();

  res.clearCookie(AUTH_COOKIE_NAME, clearOptions);

  res.status(200).json({
    success: true,
    message: "Logged out successfully.",
  });
};

// GET /auth/me — Return the verified user attached by verifyToken
export const getCurrentUser = (req: Request, res: Response): void => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
    return;
  }

  res.status(200).json({
    success: true,
    user: req.user,
  });
};
