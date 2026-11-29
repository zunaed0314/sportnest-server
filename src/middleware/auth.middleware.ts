import type { Request, Response, NextFunction } from "express";
import {
  createRemoteJWKSet,
  jwtVerify,
  SignJWT,
  type JWTPayload,
} from "jose-cjs";
import { env } from "../config/env";
import type { AuthUser, UserRole } from "../types/express";

export const AUTH_COOKIE_NAME = "sportnest_token";

// Better Auth public keys (verifies tokens issued by Next.js)
const betterAuthJWKS = createRemoteJWKSet(
  new URL(`${env.CLIENT_URL}/api/auth/jwks`),
);

// Symmetric secret key (signs & verifies our HttpOnly cookie JWT)
const cookieSecretKey: Uint8Array = new TextEncoder().encode(env.JWT_SECRET);

const resolveUserRole = (email: string): UserRole =>
  env.ADMIN_EMAILS.includes(email.toLowerCase()) ? "admin" : "user";

const extractAuthUser = (payload: JWTPayload): AuthUser | null => {
  const id = typeof payload.sub === "string" ? payload.sub.trim() : "";
  const email =
    typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const name = typeof payload.name === "string" ? payload.name.trim() : "";

  if (!id || !email) {
    return null;
  }

  const role = resolveUserRole(email);
  return name ? { id, email, name, role } : { id, email, role };
};

export const verifyBetterAuthToken = async (
  token: string,
): Promise<AuthUser | null> => {
  const { payload } = await jwtVerify(token, betterAuthJWKS, {
    issuer: env.CLIENT_URL,
    audience: env.CLIENT_URL,
  });

  return extractAuthUser(payload);
};

export const signCookieToken = async (user: AuthUser): Promise<string> => {
  return new SignJWT({
    email: user.email,
    ...(user.name ? { name: user.name } : {}),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(cookieSecretKey);
};

const verifyCookieToken = async (token: string): Promise<AuthUser | null> => {
  const { payload } = await jwtVerify(token, cookieSecretKey, {
    algorithms: ["HS256"],
  });

  return extractAuthUser(payload);
};

export const verifyToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // 1. Primary: HttpOnly JWT cookie
    const rawCookie: unknown = req.cookies?.[AUTH_COOKIE_NAME];

    if (typeof rawCookie === "string" && rawCookie.length > 0) {
      const user = await verifyCookieToken(rawCookie);

      if (!user) {
        res.status(401).json({
          success: false,
          message: "Invalid authentication token.",
        });
        return;
      }

      req.user = user;
      next();
      return;
    }

    // 2. Fallback: Better Auth Bearer header (for Next.js Server Components)
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];

    if (bearerToken) {
      const user = await verifyBetterAuthToken(bearerToken);

      if (!user) {
        res.status(401).json({
          success: false,
          message: "Invalid authentication token.",
        });
        return;
      }

      req.user = user;
      next();
      return;
    }

    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown JWT error";
    console.error("JWT verification failed:", message);

    res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token.",
    });
  }
};

export const requireAdmin = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
    return;
  }

  if (req.user.role !== "admin") {
    res.status(403).json({
      success: false,
      message: "Admin privileges required.",
    });
    return;
  }

  next();
};
