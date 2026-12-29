import { queryApp } from "./db-app";

export type UserRole = "readonly" | "tech" | "admin";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
}

const ROLE_RANK: Record<UserRole, number> = {
  readonly: 1,
  tech: 2,
  admin: 3,
};

export class AuthError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403, message: string) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

/**
 * Returns true if `userRole` satisfies `minRole` in the role hierarchy.
 */
export function hasRequiredRole(
  userRole: UserRole,
  minRole: UserRole
): boolean {
  return ROLE_RANK[userRole] >= ROLE_RANK[minRole];
}

/**
 * Extracts the authenticated user's email from Cloudflare Access SSO headers
 * (or an explicit dev header when ALLOW_DEV_AUTH_HEADER=true in non-production).
 */
export function extractRequestEmail(headers: Headers): string | null {
  const cfEmail = headers.get("cf-access-authenticated-user-email");
  if (cfEmail?.trim()) {
    return cfEmail.trim().toLowerCase();
  }

  if (
    process.env.NODE_ENV !== "production" &&
    process.env.ALLOW_DEV_AUTH_HEADER === "true"
  ) {
    const devEmail = headers.get("x-notepass-dev-email");
    if (devEmail?.trim()) {
      return devEmail.trim().toLowerCase();
    }
  }

  return null;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  is_active: boolean;
}

/**
 * Verifies the user exists in the invite-only `app.users` allow-list and has
 * `is_active = TRUE`. Returns null when unauthenticated or not invited.
 */
export async function getAuthenticatedUser(
  headers: Headers
): Promise<AuthenticatedUser | null> {
  const email = extractRequestEmail(headers);
  if (!email) {
    return null;
  }

  const result = await queryApp<UserRow>(
    `SELECT id, email, display_name, role, is_active
     FROM app.users
     WHERE lower(email) = $1 AND is_active = TRUE
     LIMIT 1`,
    [email]
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
  };
}

/**
 * Invite-only session & role guard for API routes. Throws AuthError (401/403)
 * when the caller is not an active invited user or lacks `minRole`.
 */
export async function requireAuth(
  headers: Headers,
  minRole: UserRole = "readonly"
): Promise<AuthenticatedUser> {
  const user = await getAuthenticatedUser(headers);
  if (!user) {
    throw new AuthError(
      401,
      "Unauthorized: user not authenticated or not on invite allow-list"
    );
  }

  if (!hasRequiredRole(user.role, minRole)) {
    throw new AuthError(
      403,
      `Forbidden: requires ${minRole} role or higher`
    );
  }

  return user;
}
