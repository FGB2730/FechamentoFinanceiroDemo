import { db, auditLogTable } from "@workspace/db";

/**
 * Append a row to the audit log. Designed to be fire-and-forget for write
 * endpoints; never throws to callers. Treats audit failure as an
 * observability problem, not a transactional one — the action has already
 * succeeded by the time we get here.
 */
export async function audit(opts: {
  userId?: number | null;
  action: string;
  entity: string;
  entityId?: string | number | null;
  payload?: unknown;
}): Promise<void> {
  try {
    await db.insert(auditLogTable).values({
      userId: opts.userId ?? null,
      action: opts.action,
      entity: opts.entity,
      entityId: opts.entityId == null ? null : String(opts.entityId),
      payload: (opts.payload as object | null) ?? null,
    });
  } catch (err) {
    // Intentional: audit failure must not break a successful write. Logged
    // by the global error logger if the underlying app uses pino.
    // eslint-disable-next-line no-console
    console.error("[audit] failed to write entry", { entity: opts.entity, action: opts.action, err });
  }
}

/**
 * True if (year, month) falls within an account/product activity window
 * defined by activeFrom* and optional activeTo*.
 */
export function isActiveOn(
  active: {
    activeFromYear: number;
    activeFromMonth: number;
    activeToYear: number | null;
    activeToMonth: number | null;
  },
  year: number,
  month: number,
): boolean {
  const key = year * 100 + month;
  const fromKey = active.activeFromYear * 100 + active.activeFromMonth;
  if (fromKey > key) return false;
  if (active.activeToYear == null || active.activeToMonth == null) return true;
  const toKey = active.activeToYear * 100 + active.activeToMonth;
  return toKey >= key;
}
