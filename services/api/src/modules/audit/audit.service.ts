import type { DbClient } from '../../db/database.js';
import { query } from '../../db/database.js';

export interface AuditInput {
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(input: AuditInput, client?: DbClient): Promise<void> {
  const runner = client ?? { query };
  await runner.query(
    `INSERT INTO audit_logs (actor_user_id, actor_role, action, resource_type, resource_id, request_id, ip_address, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      input.actorUserId ?? null,
      input.actorRole ?? null,
      input.action,
      input.resourceType,
      input.resourceId ?? null,
      input.requestId ?? null,
      input.ipAddress ?? null,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}
