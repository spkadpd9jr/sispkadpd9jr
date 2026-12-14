import type { NextFunction, Request, Response } from 'express';
import { pgDb, type DbExecutor } from './pgDb';
import { hashToken } from './security';
import { writeAuditLog } from './audit';
import type { AccessContext } from './domainLogic';
import type { AuthUser, RoleAssignmentSummary, UnitType } from '../shared/types';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      accessCtx?: AccessContext;
      sessionTokenHash?: string;
    }
  }
}

export async function loadAuthUser(db: DbExecutor, userId: number): Promise<AuthUser | null> {
  const userRow = await db.queryOne<{
    id: number;
    username: string;
    email: string | null;
    status: 'diundang' | 'aktif' | 'nonaktif';
    member_id: number | null;
    primary_unit_id: number | null;
    must_change_password: number;
    avatar_data_url: string | null;
    member_name: string | null;
    primary_unit_name: string | null;
  }>(
    `SELECT u.id, u.username, u.email, u.status, u.member_id, u.primary_unit_id, u.must_change_password,
            COALESCE(m.avatar_data_url, u.avatar_data_url) AS avatar_data_url,
            m.full_name AS member_name,
            ou.name AS primary_unit_name
     FROM users u
     LEFT JOIN members m ON m.id = u.member_id
     LEFT JOIN organizational_units ou ON ou.id = u.primary_unit_id
     WHERE u.id = ?`,
    [userId]
  );

  if (!userRow) return null;

  const roleRows = await db.queryAll<{
    role_id: number;
    role_code: string;
    role_name: string;
    is_approver_official: number;
    unit_id: number | null;
    unit_code: string | null;
    unit_name: string | null;
    unit_type: UnitType | null;
  }>(
    `SELECT r.id AS role_id, r.code AS role_code, r.name AS role_name, r.is_approver_official,
            ur.unit_id, ou.code AS unit_code, ou.name AS unit_name, ou.unit_type
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     LEFT JOIN organizational_units ou ON ou.id = ur.unit_id
     WHERE ur.user_id = ?`,
    [userId]
  );

  const permRows = await db.queryAll<{ code: string }>(
    `SELECT DISTINCT p.code
     FROM user_roles ur
     JOIN role_permissions rp ON rp.role_id = ur.role_id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE ur.user_id = ?`,
    [userId]
  );

  const roles: RoleAssignmentSummary[] = roleRows.map((r) => ({
    roleCode: r.role_code,
    roleName: r.role_name,
    unitId: r.unit_id != null ? Number(r.unit_id) : null,
    unitCode: r.unit_code,
    unitName: r.unit_name,
    unitType: r.unit_type,
    isApproverOfficial: Number(r.is_approver_official) === 1,
  }));

  return {
    id: Number(userRow.id),
    username: userRow.username,
    email: userRow.email,
    status: userRow.status,
    memberId: userRow.member_id != null ? Number(userRow.member_id) : null,
    memberName: userRow.member_name,
    primaryUnitId: userRow.primary_unit_id != null ? Number(userRow.primary_unit_id) : null,
    primaryUnitName: userRow.primary_unit_name,
    mustChangePassword: Number(userRow.must_change_password) === 1,
    avatarDataUrl: userRow.avatar_data_url || null,
    roles,
    permissions: permRows.map((p) => p.code),
  };
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.length >= 16) return token;
  }
  return null;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.authUser && req.accessCtx) {
    next();
    return;
  }

  const rawToken = extractBearerToken(req);
  if (!rawToken) {
    res.status(401).json({ error: 'Sesi autentikasi diperlukan untuk mengakses fitur internal.' });
    return;
  }

  try {
    const tokenHash = hashToken(rawToken);
    const session = await pgDb.queryOne<{
      id: number;
      user_id: number;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, revoked_at
       FROM sessions
       WHERE token_hash = ?`,
      [tokenHash]
    );

    if (!session || session.revoked_at) {
      res.status(401).json({ error: 'Sesi tidak valid atau telah keluar. Silakan masuk kembali.' });
      return;
    }

    const user = await loadAuthUser(pgDb, Number(session.user_id));
    if (!user || user.status !== 'aktif') {
      res.status(403).json({ error: 'Akun tidak aktif atau ditangguhkan.' });
      return;
    }

    req.authUser = user;
    req.sessionTokenHash = tokenHash;
    req.accessCtx = {
      userId: user.id,
      permissions: user.permissions,
      roles: user.roles,
    };
    next();
  } catch (err) {
    console.error('[Auth Error]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Terjadi kesalahan saat memverifikasi sesi.' });
  }
}

export function requirePermission(...requiredPerms: string[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser || !req.accessCtx) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    const allowed = requiredPerms.some((perm) => req.authUser!.permissions.includes(perm));
    if (!allowed) {
      try {
        await writeAuditLog(pgDb, {
          actorUserId: req.authUser.id,
          actorLabel: req.authUser.username,
          action: 'AKSES_DITOLAK',
          entityType: 'rbac',
          outcome: 'ditolak',
          summary: `Akses ditolak ke ${req.method} ${req.path} (izin dibutuhkan: ${requiredPerms.join(' / ')})`,
        });
      } catch {
        // ignore audit write failure on denied access
      }
      res.status(403).json({
        error: 'Anda tidak memiliki hak akses untuk tindakan ini.',
      });
      return;
    }
    next();
  };
}
