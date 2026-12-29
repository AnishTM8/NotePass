import { queryApp } from "./db-app";

export interface AuditLogInput {
  userId: string | null;
  companyId?: string | null;
  action: string;
  targetType:
    | "company"
    | "credential"
    | "asset"
    | "doc"
    | "attachment"
    | "user"
    | "session";
  targetId: string;
  headers?: Headers;
  metadata?: Record<string, unknown>;
}

export function getClientIp(headers?: Headers): string | null {
  if (!headers) return null;
  const cfIp = headers.get("cf-connecting-ip");
  if (cfIp?.trim()) return cfIp.trim();

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded?.trim()) {
    return forwarded.split(",")[0]?.trim() || null;
  }

  const realIp = headers.get("x-real-ip");
  if (realIp?.trim()) return realIp.trim();

  return null;
}

/**
 * Appends an immutable entry to `app.audit_logs`.
 */
export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  const ip = getClientIp(input.headers);
  const userAgent = input.headers?.get("user-agent") ?? null;

  await queryApp(
    `INSERT INTO app.audit_logs
       (user_id, company_id, action, target_type, target_id, ip_address, user_agent, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::inet, $7, $8::jsonb)`,
    [
      input.userId,
      input.companyId ?? null,
      input.action,
      input.targetType,
      input.targetId,
      ip,
      userAgent,
      JSON.stringify(input.metadata ?? {}),
    ]
  );
}
