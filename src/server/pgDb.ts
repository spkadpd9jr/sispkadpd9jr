import path from 'node:path';
import fs from 'node:fs';
import type { PoolClient } from 'pg';
import { pool } from '../db/index.ts';
import { getDb } from './db.ts';

const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
const UPLOAD_DIR = process.env.UPLOAD_DIR?.trim()
  ? path.resolve(process.cwd(), process.env.UPLOAD_DIR.trim())
  : path.join(STORAGE_DIR, 'uploads');

function isPostgresConfigured(): boolean {
  return Boolean(
    process.env.DATABASE_URL?.trim() ||
      (process.env.SQL_HOST?.trim() && process.env.SQL_DB_NAME?.trim())
  );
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
  ['anggota', 'Anggota', 'Anggota aktif untuk layanan internal dan e-voting', 0],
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
    'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage', 'audit:view',
  ],
  wakil_ketua_dpd: [
    'dashboard:view', 'units:view', 'members:view',
    'content:view', 'content:create', 'content:update', 'content:approve',
    'elections:view', 'elections:vote',
    'finance:view', 'correspondence:view', 'meetings:view', 'meetings:manage',
  ],
  sekretaris_dpd: [
    'dashboard:view', 'units:view', 'units:manage', 'periods:manage',
    'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'content:approve', 'policy:manage',
    'elections:view', 'elections:manage', 'elections:vote',
    'finance:view', 'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage',
  ],
  bendahara_dpd: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'elections:view', 'elections:vote',
    'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'meetings:view',
  ],
  pengurus_dpd: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'content:create', 'content:update',
    'elections:view', 'elections:vote', 'finance:view', 'correspondence:view', 'meetings:view',
  ],
  ketua_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'elections:view', 'elections:vote',
    'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage',
  ],
  sekretaris_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'members:create', 'members:update',
    'content:view', 'content:create', 'content:update', 'elections:view', 'elections:vote',
    'finance:view', 'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage',
  ],
  bendahara_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'elections:view', 'elections:vote',
    'finance:view', 'finance:create', 'finance:update', 'finance:delete', 'finance:approve_public', 'finance:export',
    'correspondence:view', 'meetings:view',
  ],
  pengurus_dpc: [
    'dashboard:view', 'units:view', 'members:view', 'content:view', 'content:create',
    'elections:view', 'elections:vote', 'correspondence:view', 'meetings:view',
  ],
  anggota: [
    'dashboard:view', 'content:view', 'elections:view', 'elections:vote', 'meetings:view',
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
        if (isPostgresConfigured()) {
          const tblCheck = await pgDb.queryOne<{ tbl: string | null }>(
            `SELECT to_regclass('public.roles') AS tbl`
          );
          if (!tblCheck?.tbl) {
            await pool.query(`
              CREATE TABLE IF NOT EXISTS organizational_units (
                id SERIAL PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                unit_type TEXT NOT NULL,
                parent_unit_id INTEGER,
                status TEXT NOT NULL DEFAULT 'aktif',
                is_public_visible INTEGER NOT NULL DEFAULT 1,
                is_dummy INTEGER NOT NULL DEFAULT 0,
                address_placeholder TEXT,
                contact_placeholder TEXT,
                description TEXT,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS leadership_periods (
                id SERIAL PRIMARY KEY,
                unit_id INTEGER REFERENCES organizational_units(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                start_date TEXT NOT NULL,
                end_date TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'draft',
                notes TEXT,
                is_placeholder INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                created_by INTEGER
              );
              CREATE TABLE IF NOT EXISTS roles (
                id SERIAL PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                description TEXT,
                is_system INTEGER NOT NULL DEFAULT 1,
                is_approver_official INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS permissions (
                id SERIAL PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                module TEXT NOT NULL,
                action TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL
              );
              CREATE TABLE IF NOT EXISTS role_permissions (
                role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
                permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
                PRIMARY KEY (role_id, permission_id)
              );
              CREATE TABLE IF NOT EXISTS members (
                id SERIAL PRIMARY KEY,
                internal_code TEXT NOT NULL UNIQUE,
                official_number_placeholder TEXT,
                full_name TEXT NOT NULL,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
                membership_status TEXT NOT NULL DEFAULT 'aktif',
                join_date TEXT,
                email_private TEXT,
                phone_private TEXT,
                address_private TEXT,
                job_position TEXT,
                kedudukan TEXT,
                birth_date TEXT,
                work_unit TEXT,
                is_public_profile INTEGER NOT NULL DEFAULT 0,
                public_display_name TEXT,
                public_bio TEXT,
                avatar_data_url TEXT,
                is_dummy INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                created_by INTEGER,
                updated_by INTEGER
              );
              CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                firebase_uid TEXT UNIQUE,
                username TEXT NOT NULL UNIQUE,
                email TEXT UNIQUE,
                password_hash TEXT NOT NULL,
                member_id INTEGER UNIQUE REFERENCES members(id) ON DELETE SET NULL,
                primary_unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
                status TEXT NOT NULL DEFAULT 'aktif',
                failed_login_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT,
                must_change_password INTEGER NOT NULL DEFAULT 0,
                avatar_data_url TEXT,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS user_roles (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
                unit_id INTEGER REFERENCES organizational_units(id) ON DELETE CASCADE,
                period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
                granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE UNIQUE INDEX IF NOT EXISTS user_roles_user_role_unit_idx ON user_roles(user_id, role_id, unit_id);
              CREATE TABLE IF NOT EXISTS sessions (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at TEXT NOT NULL,
                ip_address TEXT,
                user_agent TEXT,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                revoked_at TEXT
              );
              CREATE TABLE IF NOT EXISTS password_reset_tokens (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at TEXT NOT NULL,
                used_at TEXT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS appointments (
                id SERIAL PRIMARY KEY,
                member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id) ON DELETE CASCADE,
                period_id INTEGER NOT NULL REFERENCES leadership_periods(id) ON DELETE CASCADE,
                position_title TEXT NOT NULL,
                position_group TEXT NOT NULL DEFAULT 'pengurus',
                is_public_visible INTEGER NOT NULL DEFAULT 0,
                is_dummy INTEGER NOT NULL DEFAULT 0,
                start_date TEXT NOT NULL,
                end_date TEXT,
                status TEXT NOT NULL DEFAULT 'aktif',
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
              );
              CREATE TABLE IF NOT EXISTS attachments (
                id SERIAL PRIMARY KEY,
                storage_key TEXT NOT NULL UNIQUE,
                original_name TEXT NOT NULL,
                mime_type TEXT NOT NULL,
                size_bytes BIGINT NOT NULL,
                module TEXT NOT NULL,
                unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
                classification TEXT NOT NULL DEFAULT 'internal',
                content_base64 TEXT,
                uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS publication_policies (
                id SERIAL PRIMARY KEY,
                scope_type TEXT NOT NULL,
                unit_id INTEGER UNIQUE REFERENCES organizational_units(id) ON DELETE CASCADE,
                mode TEXT NOT NULL DEFAULT 'direct',
                allowed_approver_roles TEXT NOT NULL,
                dpc_authority TEXT NOT NULL DEFAULT 'dpd_only',
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
              );
              CREATE TABLE IF NOT EXISTS contents (
                id SERIAL PRIMARY KEY,
                content_type TEXT NOT NULL,
                title TEXT NOT NULL,
                slug TEXT NOT NULL UNIQUE,
                summary TEXT NOT NULL,
                body TEXT NOT NULL,
                category TEXT NOT NULL,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
                period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
                author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                visibility TEXT NOT NULL DEFAULT 'publik',
                status TEXT NOT NULL DEFAULT 'draft',
                policy_mode_snapshot TEXT NOT NULL DEFAULT 'direct',
                event_start_at TEXT,
                event_end_at TEXT,
                event_location TEXT,
                published_at TEXT,
                scheduled_at TEXT,
                attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
                is_dummy INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS content_revisions (
                id SERIAL PRIMARY KEY,
                content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
                revision_number INTEGER NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL,
                body TEXT NOT NULL,
                edited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS content_approvals (
                id SERIAL PRIMARY KEY,
                content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
                action TEXT NOT NULL,
                actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                actor_role_code TEXT,
                decision_note TEXT,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS elections (
                id SERIAL PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                purpose TEXT NOT NULL,
                unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
                period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
                voter_scope TEXT NOT NULL DEFAULT 'anggota_dan_pengurus',
                voter_selection_mode TEXT NOT NULL DEFAULT 'semua',
                status TEXT NOT NULL DEFAULT 'belum_dibuka',
                opens_at TEXT,
                closes_at TEXT,
                results_visibility TEXT NOT NULL DEFAULT 'voters_after_close',
                results_published INTEGER NOT NULL DEFAULT 0,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS election_options (
                id SERIAL PRIMARY KEY,
                election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
                label TEXT NOT NULL,
                description TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0
              );
              CREATE TABLE IF NOT EXISTS election_selected_members (
                election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
                member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
                PRIMARY KEY (election_id, member_id)
              );
              CREATE TABLE IF NOT EXISTS eligible_voters (
                id SERIAL PRIMARY KEY,
                election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                voter_group TEXT NOT NULL,
                has_voted INTEGER NOT NULL DEFAULT 0,
                voted_at TEXT
              );
              CREATE UNIQUE INDEX IF NOT EXISTS eligible_voters_election_user_idx ON eligible_voters(election_id, user_id);
              CREATE TABLE IF NOT EXISTS ballots (
                id SERIAL PRIMARY KEY,
                election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
                option_id INTEGER NOT NULL REFERENCES election_options(id) ON DELETE CASCADE,
                receipt_hash TEXT NOT NULL UNIQUE,
                cast_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS submissions (
                id SERIAL PRIMARY KEY,
                ticket_code TEXT NOT NULL UNIQUE,
                tracking_token_hash TEXT NOT NULL,
                is_anonymous INTEGER NOT NULL DEFAULT 1,
                submitter_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                submitter_contact_note TEXT,
                category TEXT NOT NULL,
                subject TEXT NOT NULL,
                message TEXT NOT NULL,
                target_unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
                status TEXT NOT NULL DEFAULT 'baru',
                assigned_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS submission_updates (
                id SERIAL PRIMARY KEY,
                submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
                author_type TEXT NOT NULL,
                author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                status_after TEXT NOT NULL,
                note TEXT NOT NULL,
                is_visible_to_reporter INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS financial_categories (
                id SERIAL PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                tx_type TEXT NOT NULL,
                is_placeholder INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
              );
              CREATE TABLE IF NOT EXISTS funding_sources (
                id SERIAL PRIMARY KEY,
                code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                description TEXT,
                is_placeholder INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
              );
              CREATE TABLE IF NOT EXISTS financial_transactions (
                id SERIAL PRIMARY KEY,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
                period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
                tx_type TEXT NOT NULL,
                category_id INTEGER NOT NULL REFERENCES financial_categories(id),
                funding_source_id INTEGER NOT NULL REFERENCES funding_sources(id),
                amount BIGINT NOT NULL,
                tx_date TEXT NOT NULL,
                description TEXT NOT NULL,
                receipt_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
                approval_status TEXT NOT NULL DEFAULT 'tercatat',
                approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                approved_at TEXT,
                is_dummy INTEGER NOT NULL DEFAULT 0,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS correspondence (
                id SERIAL PRIMARY KEY,
                direction TEXT NOT NULL,
                letter_number TEXT NOT NULL,
                number_pattern_used TEXT,
                letter_date TEXT NOT NULL,
                subject TEXT NOT NULL,
                counterparty TEXT NOT NULL,
                body TEXT,
                recipient_mode TEXT NOT NULL DEFAULT 'arsip',
                recipient_summary TEXT,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
                period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
                classification TEXT NOT NULL DEFAULT 'biasa',
                follow_up_status TEXT NOT NULL DEFAULT 'perlu_tindak_lanjut',
                attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
                notes TEXT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS correspondence_recipients (
                id SERIAL PRIMARY KEY,
                correspondence_id INTEGER NOT NULL REFERENCES correspondence(id) ON DELETE CASCADE,
                recipient_kind TEXT NOT NULL,
                unit_id INTEGER REFERENCES organizational_units(id) ON DELETE CASCADE,
                member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS correspondence_reads (
                correspondence_id INTEGER NOT NULL REFERENCES correspondence(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                read_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                PRIMARY KEY (correspondence_id, user_id)
              );
              CREATE TABLE IF NOT EXISTS meetings (
                id SERIAL PRIMARY KEY,
                title TEXT NOT NULL,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
                period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
                meeting_type TEXT NOT NULL DEFAULT 'internal',
                scheduled_at TEXT NOT NULL,
                location_or_link TEXT NOT NULL,
                agenda TEXT NOT NULL,
                minutes_summary TEXT,
                status TEXT NOT NULL DEFAULT 'dijadwalkan',
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS meeting_attendees (
                id SERIAL PRIMARY KEY,
                meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
                attendance_status TEXT NOT NULL DEFAULT 'diundang'
              );
              CREATE UNIQUE INDEX IF NOT EXISTS meeting_attendees_meeting_member_idx ON meeting_attendees(meeting_id, member_id);
              CREATE TABLE IF NOT EXISTS action_items (
                id SERIAL PRIMARY KEY,
                meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL,
                title TEXT NOT NULL,
                assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
                due_date TEXT,
                status TEXT NOT NULL DEFAULT 'terbuka',
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS notifications (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                category TEXT NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                link_tab TEXT,
                is_read INTEGER NOT NULL DEFAULT 0,
                read_at TEXT,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS notification_preferences (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                in_app_enabled INTEGER NOT NULL DEFAULT 1,
                email_adapter_enabled INTEGER NOT NULL DEFAULT 0,
                sms_adapter_enabled INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS system_configs (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                description TEXT NOT NULL,
                updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                updated_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
              CREATE TABLE IF NOT EXISTS audit_logs (
                id SERIAL PRIMARY KEY,
                actor_user_id INTEGER,
                actor_label TEXT NOT NULL,
                action TEXT NOT NULL,
                entity_type TEXT NOT NULL,
                entity_id TEXT,
                unit_id INTEGER,
                outcome TEXT NOT NULL,
                summary TEXT NOT NULL,
                metadata_json TEXT,
                created_at TEXT NOT NULL DEFAULT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
              );
            `);
          } else {
            await pool.query(`ALTER TABLE members ADD COLUMN IF NOT EXISTS kedudukan TEXT`);
          }
        }

        const roleCount = await pgDb.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM roles`);
        if (Number(roleCount?.cnt ?? 0) > 0) {
          // Ensure removed Aspirasi & Pengaduan RBAC entries are cleaned up on existing PG/SQLite DBs
          await pgDb.exec(`DELETE FROM permissions WHERE module = 'submissions'`);
          await pgDb.exec(`DELETE FROM roles WHERE code = 'petugas_aspirasi'`);
          await pgDb.exec(`DELETE FROM notifications WHERE category = 'aspirasi' OR link_tab = 'submissions'`);
          return;
        }

        await withTransaction(async (tx) => {
          await tx.exec(
            `INSERT INTO organizational_units (id, code, name, unit_type, parent_unit_id, status, is_public_visible, is_dummy, description)
             VALUES (1, 'DPD-9-JBR', 'DPD 9 JEMBER', 'DPD', NULL, 'aktif', 1, 0, 'Dewan Pengurus Daerah 9 Jember — Unit Induk Organisasi')
             ON CONFLICT (id) DO NOTHING`
          );
          if (isPostgresConfigured()) {
            await tx.exec(
              `SELECT setval(pg_get_serial_sequence('public.organizational_units', 'id'), COALESCE((SELECT MAX(id) FROM organizational_units), 1), true)`
            );
          }

          await tx.exec(
            `INSERT INTO leadership_periods (id, name, unit_id, start_date, end_date, status, notes, is_placeholder)
             VALUES (1, 'Periode Awal DPD 9 Jember', 1, '2026-01-01', '2029-12-31', 'aktif', 'Periode kepengurusan awal.', 0)
             ON CONFLICT (id) DO NOTHING`
          );
          if (isPostgresConfigured()) {
            await tx.exec(
              `SELECT setval(pg_get_serial_sequence('public.leadership_periods', 'id'), COALESCE((SELECT MAX(id) FROM leadership_periods), 1), true)`
            );
          }

          for (const [code, name, desc, isApprover] of DEFAULT_ROLES) {
            await tx.exec(
              `INSERT INTO roles (code, name, description, is_approver_official, is_system)
               VALUES (?, ?, ?, ?, 1) ON CONFLICT (code) DO NOTHING`,
              [code, name, desc, isApprover]
            );
          }

          for (const [code, mod, desc] of DEFAULT_PERMISSIONS) {
            const action = code.split(':')[1] || mod;
            await tx.exec(
              `INSERT INTO permissions (code, module, action, description)
               VALUES (?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`,
              [code, mod, action, desc]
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
