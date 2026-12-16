import type { DbExecutor } from './pgDb';

export interface AuditInput {
  actorUserId: number | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  unitId?: number | null;
  outcome: 'berhasil' | 'ditolak' | 'gagal';
  summary: string;
  metadata?: Record<string, unknown>;
}

const REDACTED_KEYS = new Set([
  'password',
  'password_hash',
  'token',
  'token_hash',
  'tracking_code',
  'tracking_token_hash',
  'option_id',
  'ballot',
  'submitter_contact_note',
]);

function sanitizeMetadata(meta?: Record<string, unknown>): string | null {
  if (!meta) return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      clean[k] = '[DISEMBUNYIKAN]';
    } else {
      clean[k] = v;
    }
  }
  return JSON.stringify(clean);
}

export async function writeAuditLog(db: DbExecutor, entry: AuditInput): Promise<void> {
  await db.exec(
    `INSERT INTO audit_logs
     (actor_user_id, actor_label, action, entity_type, entity_id, unit_id, outcome, summary, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.actorUserId,
      entry.actorLabel,
      entry.action,
      entry.entityType,
      entry.entityId != null ? String(entry.entityId) : null,
      entry.unitId ?? null,
      entry.outcome,
      entry.summary,
      sanitizeMetadata(entry.metadata),
    ]
  );
}

export async function createInternalNotification(
  db: DbExecutor,
  params: {
    userId: number;
    category: string;
    title: string;
    body: string;
    linkTab?: string;
  }
): Promise<void> {
  const pref = await db.queryOne<{ in_app_enabled: number }>(
    `SELECT in_app_enabled FROM notification_preferences WHERE user_id = ?`,
    [params.userId]
  );
  if (pref && Number(pref.in_app_enabled) === 0) {
    return;
  }
  await db.exec(
    `INSERT INTO notifications (user_id, category, title, body, link_tab) VALUES (?, ?, ?, ?, ?)`,
    [params.userId, params.category, params.title, params.body, params.linkTab ?? null]
  );
}

export async function notifyUsersWithRoleOrPermission(
  db: DbExecutor,
  params: {
    permissionCode?: string;
    roleCodes?: string[];
    unitId?: number | null;
    category: string;
    title: string;
    body: string;
    linkTab?: string;
    excludeUserId?: number;
  }
): Promise<void> {
  let userRows: Array<{ id: number }> = [];
  if (params.roleCodes && params.roleCodes.length > 0) {
    const placeholders = params.roleCodes.map(() => '?').join(',');
    userRows = await db.queryAll<{ id: number }>(
      `SELECT DISTINCT u.id
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE u.status = 'aktif' AND r.code IN (${placeholders})
         AND (?::int IS NULL OR ur.unit_id IS NULL OR ur.unit_id = ?::int)`,
      [...params.roleCodes, params.unitId ?? null, params.unitId ?? null]
    );
  } else if (params.permissionCode) {
    userRows = await db.queryAll<{ id: number }>(
      `SELECT DISTINCT u.id
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE u.status = 'aktif' AND p.code = ?
         AND (?::int IS NULL OR ur.unit_id IS NULL OR ur.unit_id = ?::int)`,
      [params.permissionCode, params.unitId ?? null, params.unitId ?? null]
    );
  }

  for (const row of userRows) {
    if (params.excludeUserId && Number(row.id) === params.excludeUserId) continue;
    await createInternalNotification(db, {
      userId: Number(row.id),
      category: params.category,
      title: params.title,
      body: params.body,
      linkTab: params.linkTab,
    });
  }
}
