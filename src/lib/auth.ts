import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { queryApp } from "./db-app";

export type UserRole = "readonly" | "tech" | "admin";

export const SESSION_COOKIE_NAME = "notepass_session";
const SESSION_TTL_HOURS = 12;

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  mfaRequired: boolean;
  totpEnabled: boolean;
  mfaVerified: boolean;
  sessionId: string;
}

const ROLE_RANK: Record<UserRole, number> = {
  readonly: 1,
  tech: 2,
  admin: 3,
};

export class AuthError extends Error {
  readonly status: 401 | 403;
  readonly code: string;

  constructor(status: 401 | 403, message: string, code = "AUTH_ERROR") {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

export function hasRequiredRole(
  userRole: UserRole,
  minRole: UserRole
): boolean {
  return ROLE_RANK[userRole] >= ROLE_RANK[minRole];
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function parseSessionCookie(headers: Headers): string | null {
  const cookieHeader = headers.get("cookie");
  if (!cookieHeader) return null;

  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      const value = part.slice(idx + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function shouldUseSecureCookie(headers: Headers): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  return headers.get("x-forwarded-proto") === "https";
}

export function setSessionCookie(
  response: NextResponse,
  token: string,
  headers: Headers
): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(headers),
    path: "/",
    maxAge: SESSION_TTL_HOURS * 60 * 60,
  });
}

export function clearSessionCookie(
  response: NextResponse,
  headers: Headers
): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(headers),
    path: "/",
    maxAge: 0,
  });
}

interface SessionRow {
  session_id: string;
  mfa_verified: boolean;
  user_id: string;
  email: string;
  display_name: string;
  role: UserRole;
  is_active: boolean;
  mfa_required: boolean;
  totp_enabled: boolean | null;
}

/**
 * Resolves the active session from `notepass_session` cookie and verifies the
 * user exists and has `is_active = TRUE` in `app.users`.
 */
export async function getAuthenticatedUser(
  headers: Headers
): Promise<AuthenticatedUser | null> {
  const token = parseSessionCookie(headers);
  if (!token) {
    return null;
  }

  const tokenHash = hashToken(token);
  const res = await queryApp<SessionRow>(
    `SELECT
       s.id AS session_id,
       s.mfa_verified,
       u.id AS user_id,
       u.email,
       u.display_name,
       u.role,
       u.is_active,
       u.mfa_required,
       m.totp_enabled
     FROM app.sessions s
     INNER JOIN app.users u ON u.id = s.user_id
     LEFT JOIN app.user_mfa m ON m.user_id = u.id
     WHERE s.token_hash = $1
       AND s.expires_at > now()
       AND u.is_active = TRUE
     LIMIT 1`,
    [tokenHash]
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }

  queryApp("UPDATE app.sessions SET last_seen_at = now() WHERE id = $1", [
    row.session_id,
  ]).catch(() => {});

  return {
    id: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
    mfaRequired: row.mfa_required,
    totpEnabled: Boolean(row.totp_enabled),
    mfaVerified: row.mfa_verified,
    sessionId: row.session_id,
  };
}

export interface RequireAuthOptions {
  minRole?: UserRole;
  allowPendingMfa?: boolean;
}

/**
 * Invite-only session, MFA, and role guard for API routes.
 */
export async function requireAuth(
  headers: Headers,
  options: RequireAuthOptions | UserRole = {}
): Promise<AuthenticatedUser> {
  const opts: RequireAuthOptions =
    typeof options === "string" ? { minRole: options } : options;
  const minRole = opts.minRole ?? "readonly";
  const allowPendingMfa = opts.allowPendingMfa ?? false;

  const user = await getAuthenticatedUser(headers);
  if (!user) {
    throw new AuthError(
      401,
      "Authentication required or user is inactive",
      "UNAUTHORIZED"
    );
  }

  const needsMfa = user.totpEnabled || user.mfaRequired;
  if (!allowPendingMfa && needsMfa && !user.mfaVerified) {
    throw new AuthError(
      403,
      "Two-factor authentication verification required",
      user.totpEnabled ? "MFA_REQUIRED" : "MFA_ENROLL_REQUIRED"
    );
  }

  if (!hasRequiredRole(user.role, minRole)) {
    throw new AuthError(
      403,
      `Forbidden: requires ${minRole} role or higher`,
      "FORBIDDEN"
    );
  }

  return user;
}

export function authErrorResponse(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    const res = NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
    if (err.status === 401) {
      res.cookies.set({
        name: SESSION_COOKIE_NAME,
        value: "",
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      });
    }
    return res;
  }
  console.error("[notepass] API error:", err);
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500 }
  );
}
