import path from 'node:path';
import fs from 'node:fs';
import type { PoolClient } from 'pg';
import { pool } from '../db/index.ts';
import { getDb } from './db.ts';

const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
const UPLOAD_DIR = path.join(STORAGE_DIR, 'uploads');

function isPostgresConfigured(): boolean {
  return Boolean(process.env.SQL_HOST?.trim() && process.env.SQL_DB_NAME?.trim());
}

export function getUploadDir(): string {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  return UPLOAD_DIR;
}

/**
 * Converts positional `?` placeholders outside single-quoted string literals
 * to PostgreSQL `$1, $2, ...` syntax.
 */
function toPgSql(sql: string): string {
  let out = '';
  let idx = 0;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Translates PostgreSQL-isms used in route SQL queries to SQLite-compatible SQL
 * outside single-quoted string literals.
 */
function toSqliteSql(sql: string): string {
  const withGroupConcat = sql
    .replace(
      /\bSTRING_AGG\(\s*DISTINCT\s+([^,()]+(?:\([^)]*\))?(?:::(?:int|integer|bigint|text))?)\s*,\s*'[^']*'\s*\)/gi,
      'GROUP_CONCAT(DISTINCT $1)'
    )
    .replace(
      /\bSTRING_AGG\(\s*([^,()]+(?:\([^)]*\))?(?:::(?:int|integer|bigint|text))?)\s*,\s*('[^']*')\s*\)/gi,
      'GROUP_CONCAT($1, $2)'
    );

  const parts = withGroupConcat.split(/('(?:''|[^'])*')/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // keep string literals untouched
      return part
        .replace(/::(int|integer|bigint|text)\b/gi, '')
        .replace(/\bILIKE\b/gi, 'LIKE');
    })
    .join('');
}

function normalizeSqliteParams(params: unknown[]): unknown[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (p instanceof Date) return p.toISOString();
    return p;
  });
}

/**
 * Formats current UTC timestamp matching the ISO-like format stored across the app.
 */
export function nowSqlTimestamp(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export interface DbExecutor {
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  exec(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  insertReturningId(sql: string, params?: unknown[]): Promise<number>;
}

function makeExecutor(runner: { query: PoolClient['query'] }): DbExecutor {
  return {
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await runner.query(toPgSql(sql), params);
      return res.rows as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const res = await runner.query(toPgSql(sql), params);
      return res.rows[0] as T | undefined;
    },
    async exec(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
      const res = await runner.query(toPgSql(sql), params);
      return { rowCount: res.rowCount ?? 0 };
    },
    async insertReturningId(sql: string, params: unknown[] = []): Promise<number> {
      const trimmed = sql.trim().replace(/;$/, '');
      const hasReturning = /\bRETURNING\b/i.test(trimmed);
      const finalSql = hasReturning ? trimmed : `${trimmed} RETURNING id`;
      const res = await runner.query(toPgSql(finalSql), params);
      const row = res.rows[0] as { id?: number | string } | undefined;
      return Number(row?.id ?? 0);
    },
  };
}

function makeSqliteExecutor(): DbExecutor {
  return {
    async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const sqliteDb = getDb();
      const stmt = sqliteDb.prepare(toSqliteSql(sql));
      return stmt.all(...normalizeSqliteParams(params)) as T[];
    },
    async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const sqliteDb = getDb();
      const stmt = sqliteDb.prepare(toSqliteSql(sql));
      return stmt.get(...normalizeSqliteParams(params)) as T | undefined;
    },
    async exec(sql: string, params: unknown[] = []): Promise<{ rowCount: number }> {
      const sqliteDb = getDb();
      const stmt = sqliteDb.prepare(toSqliteSql(sql));
      const info = stmt.run(...normalizeSqliteParams(params));
      return { rowCount: info.changes };
    },
    async insertReturningId(sql: string, params: unknown[] = []): Promise<number> {
      const sqliteDb = getDb();
      const translated = toSqliteSql(sql).trim().replace(/;$/, '');
      const bound = normalizeSqliteParams(params);
      if (/\bRETURNING\b/i.test(translated)) {
        const row = sqliteDb.prepare(translated).get(...bound) as { id?: number | string } | undefined;
        return Number(row?.id ?? 0);
      }
      const info = sqliteDb.prepare(translated).run(...bound);
      return Number(info.lastInsertRowid ?? 0);
    },
  };
}

const pgExecutor: DbExecutor = makeExecutor(pool);
const sqliteExecutor: DbExecutor = makeSqliteExecutor();

export const pgDb: DbExecutor = {
  queryAll: (sql, params) => (isPostgresConfigured() ? pgExecutor : sqliteExecutor).queryAll(sql, params),
  queryOne: (sql, params) => (isPostgresConfigured() ? pgExecutor : sqliteExecutor).queryOne(sql, params),
  exec: (sql, params) => (isPostgresConfigured() ? pgExecutor : sqliteExecutor).exec(sql, params),
  insertReturningId: (sql, params) =>
    (isPostgresConfigured() ? pgExecutor : sqliteExecutor).insertReturningId(sql, params),
};

let sqliteTxQueue: Promise<unknown> = Promise.resolve();

export async function withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  if (!isPostgresConfigured()) {
    const run = sqliteTxQueue.then(async () => {
      const sqliteDb = getDb();
      sqliteDb.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(sqliteExecutor);
        sqliteDb.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK');
        } catch {
          // ignore rollback error if transaction was already rolled back
        }
        throw err;
      }
    });
    sqliteTxQueue = run.catch(() => {});
    return run;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(makeExecutor(client));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Checks if a PostgreSQL or SQLite error is a unique constraint violation.
 */
export function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code = (err as { code?: string }).code;
  return (
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    code === 'SQLITE_CONSTRAINT'
  );
}

const DEFAULT_ROLES: Array<[string, string, string, number]> = [
  ['superadmin', 'Superadmin / Pengelola Sistem', 'Pengelola teknis & akses sistem penuh (non-persetujuan konten otomatis)', 0],
  ['ketua_dpd', 'Ketua DPD 9 JEMBER', 'Pimpinan tertinggi tingkat DPD; pejabat persetujuan konten', 1],
  ['wakil_ketua_dpd', 'Wakil Ketua DPD 9 JEMBER', 'Wakil pimpinan tingkat DPD; pejabat persetujuan konten', 1],
  ['sekretaris_dpd', 'Sekretaris DPD 9 JEMBER', 'Sekretariat & surat-menyurat DPD; pejabat persetujuan konten', 1],
  ['bendahara_dpd', 'Bendahara DPD 9 JEMBER', 'Pengelola keuangan tingkat DPD', 0],
  ['pengurus_dpd', 'Pengurus DPD 9 JEMBER', 'Pengurus operasional tingkat DPD', 0],
  ['ketua_dpc', 'Ketua DPC', 'Pimpinan unit cabang DPC (akses terbatas unit sendiri)', 0],
  ['sekretaris_dpc', 'Sekretaris DPC', 'Sekretariat unit cabang DPC', 0],
  ['bendahara_dpc', 'Bendahara DPC', 'Pengelola keuangan unit cabang DPC', 0],
  ['pengurus_dpc', 'Pengurus DPC', 'Pengurus operasional unit cabang DPC', 0],
  ['petugas_aspirasi', 'Petugas Penanganan Aspirasi', 'Menangani tiket aspirasi & pengaduan yang ditugaskan', 0],
  ['anggota', 'Anggota', 'Anggota aktif untuk layanan internal, aspirasi, dan e-voting', 0],
];

const DEFAULT_PERMISSIONS: Array<[string, string, string]> = [
  ['dashboard:view', 'dashboard', 'Melihat ringkasan dashboard internal'],
  ['units:view', 'units', 'Melihat daftar unit DPD & DPC'],
  ['units:manage', 'units', 'Mengelola unit DPD & DPC'],
  ['periods:manage', 'periods', 'Mengelola periode kepengurusan & penugasan jabatan'],
  ['members:view', 'members', 'Melihat direktori anggota internal'],
  ['members:create', 'members', 'Menambah profil anggota'],
  ['members:update', 'members', 'Memperbarui profil anggota'],
  ['members:archive', 'members', 'Mengarsipkan/menghapus profil anggota'],
  ['accounts:manage', 'accounts', 'Mengelola akun pengguna dan token reset'],
  ['rbac:manage', 'rbac', 'Mengelola peran dan matriks izin'],
  ['config:manage', 'config', 'Mengelola konfigurasi sistem'],
  ['audit:view', 'audit', 'Melihat log audit keamanan'],
  ['content:view', 'content', 'Melihat daftar berita, publikasi, dan kegiatan internal'],
  ['content:create', 'content', 'Membuat draf/pengajuan konten'],
  ['content:update', 'content', 'Menyunting konten'],
  ['content:approve', 'content', 'Menyetujui/menolak publikasi konten'],
  ['content:archive', 'content', 'Mengarsipkan/menghapus konten'],
  ['policy:manage', 'policy', 'Mengelola kebijakan publikasi konten'],
  ['elections:view', 'elections', 'Melihat daftar pemilihan internal'],
  ['elections:manage', 'elections', 'Mengelola jadwal, opsi, dan pemilih e-voting'],
  ['elections:vote', 'elections', 'Memberikan suara pada e-voting internal'],
  ['elections:results', 'elections', 'Melihat hasil e-voting khusus panitia'],
  ['submissions:create', 'submissions', 'Mengirim aspirasi/pengaduan dari akun internal'],
  ['submissions:view_assigned', 'submissions', 'Melihat tiket aspirasi yang ditugaskan'],
  ['submissions:manage', 'submissions', 'Mengelola dan meneruskan tiket aspirasi'],
  ['finance:view', 'finance', 'Melihat buku kas keuangan internal'],
  ['finance:create', 'finance', 'Mencatat transaksi keuangan baru'],
  ['finance:update', 'finance', 'Memperbarui transaksi keuangan'],
  ['finance:delete', 'finance', 'Menghapus transaksi keuangan'],
  ['finance:approve_public', 'finance', 'Menyetujui ringkasan keuangan untuk publik'],
  ['finance:export', 'finance', 'Mengekspor laporan keuangan XLSX/PDF'],
  ['correspondence:view', 'correspondence', 'Melihat surat dan arsip dokumen'],
  ['correspondence:manage', 'correspondence', 'Membuat dan mengirim surat/arsip dokumen'],
  ['meetings:view', 'meetings', 'Melihat agenda rapat dan tindak lanjut'],
  ['meetings:manage', 'meetings', 'Mengelola rapat, notulen, dan tindak lanjut'],
];

const DEFAULT_ROLE_GRANTS: Record<string, string[]> = {
  superadmin: DEFAULT_PERMISSIONS.map((p) => p[0]),
  ketua_dpd: [
    'dashboard:view', 'units:view', 'units:manage', 'periods:manage', 'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'content:approve', 'content:archive', 'policy:manage',
    'elections:view', 'elections:manage', 'elections:vote', 'elections:results',
    'submissions:create', 'submissions:view_assigned', 'submissions:manage',
    'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage', 'audit:view',
  ],
  wakil_ketua_dpd: [
    'dashboard:view', 'units:view', 'members:view',
    'content:view', 'content:create', 'content:update', 'content:approve',
    'elections:view', 'elections:vote', 'submissions:create', 'submissions:view_assigned',
    'finance:view', 'correspondence:view', 'meetings:view', 'meetings:manage',
  ],
  sekretaris_dpd: [
    'dashboard:view', 'units:view', 'units:manage', 'periods:manage',
    'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'content:approve', 'policy:manage',
    'elections:view', 'elections:manage', 'elections:vote',
    'submissions:create', 'submissions:view_assigned', 'submissions:manage',
    'finance:view', 'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage',
  ],
  bendahara_dpd: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'elections:view', 'elections:vote',
    'submissions:create', 'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'meetings:view',
  ],
  pengurus_dpd: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'content:create', 'content:update',
    'elections:view', 'elections:vote', 'submissions:create', 'finance:view', 'correspondence:view', 'meetings:view',
  ],
  ketua_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'elections:view', 'elections:vote',
    'submissions:create', 'submissions:view_assigned', 'submissions:manage',
    'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage',
  ],
  sekretaris_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'elections:view', 'elections:vote',
    'submissions:create', 'submissions:view_assigned', 'submissions:manage',
    'finance:view', 'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage',
  ],
  bendahara_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'elections:view', 'elections:vote',
    'submissions:create', 'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'meetings:view',
  ],
  pengurus_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'content:create',
    'elections:view', 'elections:vote', 'submissions:create', 'correspondence:view', 'meetings:view',
  ],
  petugas_aspirasi: [
    'dashboard:view', 'units:view', 'content:view', 'elections:view', 'elections:vote',
    'submissions:create', 'submissions:view_assigned', 'meetings:view',
  ],
  anggota: [
    'dashboard:view', 'content:view', 'elections:view', 'elections:vote', 'submissions:create', 'meetings:view',
  ],
};

let seedPromise: Promise<void> | null = null;

/**
 * Lazily and idempotently seeds baseline master data ONLY when a fresh empty
 * database (e.g., first publish on Cloud Run production DB) is encountered.
 * Never runs eagerly on server startup.
 */
export async function ensureSeedData(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      try {
        const roleCount = await pgDb.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM roles`);
        if (Number(roleCount?.cnt ?? 0) > 0) {
          return;
        }

        await withTransaction(async (tx) => {
          await tx.exec(
            `INSERT INTO organizational_units (id, code, name, unit_type, parent_unit_id, status, is_public_visible, is_dummy, description)
             VALUES (1, 'DPD-9-JBR', 'DPD 9 JEMBER', 'DPD', NULL, 'aktif', 1, 0, 'Dewan Pengurus Daerah 9 Jember — Unit Induk Organisasi')
             ON CONFLICT (id) DO NOTHING`
          );
          await tx.exec(
            `SELECT setval(pg_get_serial_sequence('public.organizational_units', 'id'), COALESCE((SELECT MAX(id) FROM organizational_units), 1), true)`
          );

          await tx.exec(
            `INSERT INTO leadership_periods (id, name, unit_id, start_date, end_date, status, notes, is_placeholder)
             VALUES (1, 'Periode Awal DPD 9 Jember', 1, '2026-01-01', '2029-12-31', 'aktif', 'Periode kepengurusan awal.', 0)
             ON CONFLICT (id) DO NOTHING`
          );
          await tx.exec(
            `SELECT setval(pg_get_serial_sequence('public.leadership_periods', 'id'), COALESCE((SELECT MAX(id) FROM leadership_periods), 1), true)`
          );

          for (const [code, name, desc, isApprover] of DEFAULT_ROLES) {
            await tx.exec(
              `INSERT INTO roles (code, name, description, is_approver_official, is_system)
               VALUES (?, ?, ?, ?, 1) ON CONFLICT (code) DO NOTHING`,
              [code, name, desc, isApprover]
            );
          }

          for (const [code, mod, desc] of DEFAULT_PERMISSIONS) {
            await tx.exec(
              `INSERT INTO permissions (code, module, description)
               VALUES (?, ?, ?) ON CONFLICT (code) DO NOTHING`,
              [code, mod, desc]
            );
          }

          const roles = await tx.queryAll<{ id: number; code: string }>(`SELECT id, code FROM roles`);
          const perms = await tx.queryAll<{ id: number; code: string }>(`SELECT id, code FROM permissions`);
          const roleMap = new Map(roles.map((r) => [r.code, r.id]));
          const permMap = new Map(perms.map((p) => [p.code, p.id]));

          for (const [roleCode, permCodes] of Object.entries(DEFAULT_ROLE_GRANTS)) {
            const roleId = roleMap.get(roleCode);
            if (!roleId) continue;
            for (const pCode of permCodes) {
              const permId = permMap.get(pCode);
              if (!permId) continue;
              await tx.exec(
                `INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT DO NOTHING`,
                [roleId, permId]
              );
            }
          }

          await tx.exec(
            `INSERT INTO publication_policies (scope_type, unit_id, mode, allowed_approver_roles, dpc_authority)
             VALUES ('DPD', NULL, 'direct', '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]', 'dpd_only'),
                    ('DPC_DEFAULT', NULL, 'approval', '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]', 'dpd_only')
             ON CONFLICT DO NOTHING`
          );

          await tx.exec(
            `INSERT INTO financial_categories (code, name, tx_type) VALUES
             ('IURAN', 'Iuran Anggota', 'pemasukan'),
             ('DONASI', 'Bantuan / Kegiatan', 'pemasukan'),
             ('OPS', 'Operasional Sekretariat', 'pengeluaran'),
             ('KEG', 'Kegiatan & Sosial', 'pengeluaran')
             ON CONFLICT (code) DO NOTHING`
          );

          await tx.exec(
            `INSERT INTO funding_sources (code, name) VALUES
             ('KAS_UTAMA', 'Kas Utama Organisasi'),
             ('DANA_KEGIATAN', 'Dana Kegiatan Khusus')
             ON CONFLICT (code) DO NOTHING`
          );

          const configs: Array<[string, Record<string, unknown>, string]> = [
            [
              'organization_profile',
              {
                officialName: 'DPD 9 JEMBER',
                shortName: 'SISPKA DPD 9 JEMBER',
                tagline: 'Sistem Informasi Serikat Pekerja Kereta Api DPD 9 Jember',
              },
              'Profil resmi organisasi yang tampil di portal publik.',
            ],
            [
              'letter_number_pattern',
              {
                incomingPattern: '{NO}/SM/{UNIT}/{BLN_ROMAWI}/{THN}',
                outgoingPattern: '{NO}/SK/{UNIT}/{BLN_ROMAWI}/{THN}',
              },
              'Pola penomoran surat masuk dan surat keluar.',
            ],
            [
              'roadmap_status',
              {
                koorbidDashboard: 'DITUNDA',
                externalNotificationChannels: 'BELUM AKTIF',
              },
              'Status fitur roadmap organisasi.',
            ],
            [
              'privacy_retention_policy',
              {
                anonymityGuarantee: 'Identitas pelapor anonim tidak disimpan.',
                retentionDays: 365,
              },
              'Kebijakan privasi dan retensi data.',
            ],
          ];
          for (const [key, value, description] of configs) {
            await tx.exec(
              `INSERT INTO system_configs (key, value_json, description) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING`,
              [key, JSON.stringify(value), description]
            );
          }
        });
      } catch (err) {
        // Allow retry on a subsequent request if the initial transient attempt failed
        seedPromise = null;
        throw err;
      }
    })();
  }
  return seedPromise;
}
