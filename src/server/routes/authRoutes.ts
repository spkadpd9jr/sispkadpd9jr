import { Router } from 'express';
import { z } from 'zod';
import { ensureSeedData, nowSqlTimestamp, pgDb, withTransaction } from '../pgDb';
import {
  generateRandomToken,
  hashPassword,
  hashToken,
  sha256Hex,
  verifyPassword,
} from '../security';
import { loadAuthUser, requireAuth } from '../authMiddleware';
import { writeAuditLog } from '../audit';
import {
  estimateDataUrlBytes,
  isValidPortalImageDataUrl,
  MAX_PORTAL_IMAGE_BYTES,
} from '../../shared/portalVisual';
import { adminAuth } from '../../lib/firebase-admin';

export const authRoutes = Router();

authRoutes.get('/setup-status', async (_req, res) => {
  try {
    await ensureSeedData();
    const row = await pgDb.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM users`);
    const passcodeConfigured = Boolean(
      process.env.ADMIN_BOOTSTRAP_PASSCODE && process.env.ADMIN_BOOTSTRAP_PASSCODE.trim().length > 0
    );
    res.json({
      needsFirstRunSetup: Number(row?.cnt ?? 0) === 0,
      passcodeRequired: passcodeConfigured,
    });
  } catch (err) {
    console.error('[setup-status]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memeriksa status sistem.' });
  }
});

const claimSchema = z.object({
  username: z.string().trim().min(3, 'Nama pengguna minimal 3 karakter.').max(40),
  email: z.string().trim().email('Format email tidak valid.').optional().or(z.literal('')),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter.').max(128),
  bootstrapPasscode: z.string().optional(),
});

authRoutes.post('/first-run-claim', async (req, res) => {
  const parsed = claimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid.' });
    return;
  }

  const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
  if (envPasscode && parsed.data.bootstrapPasscode !== envPasscode) {
    res.status(403).json({ error: 'Kode aktivasi bootstrap tidak sesuai.' });
    return;
  }

  const { username, email, password } = parsed.data;

  try {
    await ensureSeedData();
    const result = await withTransaction(async (tx) => {
      const existingCountRow = await tx.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM users`);
      if (Number(existingCountRow?.cnt ?? 0) > 0) {
        return { conflict: true as const };
      }

      const passwordHash = hashPassword(password);
      const userId = await tx.insertReturningId(
        `INSERT INTO users (username, email, password_hash, primary_unit_id, status, must_change_password)
         VALUES (?, ?, ?, 1, 'aktif', 0)`,
        [username.toLowerCase(), email ? email.toLowerCase() : null, passwordHash]
      );

      const superadminRole = await tx.queryOne<{ id: number }>(`SELECT id FROM roles WHERE code = 'superadmin'`);
      if (!superadminRole) throw new Error('ROLE_MISSING');

      await tx.exec(
        `INSERT INTO user_roles (user_id, role_id, unit_id, period_id) VALUES (?, ?, 1, 1)`,
        [userId, Number(superadminRole.id)]
      );

      const rawToken = generateRandomToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = '2099-12-31T23:59:59.000Z';
      await tx.exec(
        `INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)`,
        [userId, tokenHash, expiresAt, req.ip || null, req.headers['user-agent'] || null]
      );

      await writeAuditLog(tx, {
        actorUserId: userId,
        actorLabel: username.toLowerCase(),
        action: 'KLAIM_SUPERADMIN_AWAL',
        entityType: 'users',
        entityId: userId,
        unitId: 1,
        outcome: 'berhasil',
        summary: `Akun pengelola awal (${username.toLowerCase()}) diaktifkan melalui setup pertama kali.`,
      });

      return { conflict: false as const, userId, rawToken };
    });

    if (result.conflict) {
      res.status(409).json({ error: 'Akun pengelola awal sudah pernah diaktifkan.' });
      return;
    }

    const user = await loadAuthUser(pgDb, result.userId);
    res.status(201).json({
      token: result.rawToken,
      user,
    });
  } catch (err) {
    console.error('[first-run-claim]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mengaktifkan akun awal.' });
  }
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Nama pengguna atau email wajib diisi.'),
  password: z.string().min(1, 'Kata sandi wajib diisi.'),
});

authRoutes.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input login tidak valid.' });
    return;
  }

  try {
    await ensureSeedData();
    const identifier = parsed.data.username.toLowerCase();
    const userRow = await pgDb.queryOne<{
      id: number;
      username: string;
      password_hash: string;
      status: string;
      failed_login_attempts: number;
      locked_until: string | null;
    }>(
      `SELECT id, username, password_hash, status, failed_login_attempts, locked_until
       FROM users
       WHERE lower(username) = ? OR lower(email) = ?`,
      [identifier, identifier]
    );

    if (!userRow) {
      await writeAuditLog(pgDb, {
        actorUserId: null,
        actorLabel: identifier,
        action: 'LOGIN_GAGAL',
        entityType: 'sessions',
        outcome: 'gagal',
        summary: 'Percobaan login dengan kredensial tidak ditemukan.',
      });
      res.status(401).json({ error: 'Nama pengguna atau kata sandi tidak sesuai.' });
      return;
    }

    if (userRow.locked_until && new Date(userRow.locked_until).getTime() > Date.now()) {
      res.status(429).json({
        error: 'Akun terkunci sementara karena terlalu banyak percobaan gagal. Coba beberapa menit lagi.',
      });
      return;
    }

    if (userRow.status !== 'aktif') {
      res.status(403).json({ error: 'Akun belum aktif atau telah dinonaktifkan oleh pengelola.' });
      return;
    }

    const valid = verifyPassword(parsed.data.password, userRow.password_hash);
    if (!valid) {
      const attempts = Number(userRow.failed_login_attempts) + 1;
      const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await pgDb.exec(
        `UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?`,
        [attempts, lockUntil, Number(userRow.id)]
      );
      await writeAuditLog(pgDb, {
        actorUserId: Number(userRow.id),
        actorLabel: userRow.username,
        action: 'LOGIN_GAGAL',
        entityType: 'sessions',
        entityId: Number(userRow.id),
        outcome: 'gagal',
        summary: `Kata sandi salah (percobaan ke-${attempts}).`,
      });
      res.status(401).json({ error: 'Nama pengguna atau kata sandi tidak sesuai.' });
      return;
    }

    await pgDb.exec(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?`, [
      Number(userRow.id),
    ]);

    const rawToken = generateRandomToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = '2099-12-31T23:59:59.000Z';
    await pgDb.exec(
      `INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)`,
      [Number(userRow.id), tokenHash, expiresAt, req.ip || null, req.headers['user-agent'] || null]
    );

    await writeAuditLog(pgDb, {
      actorUserId: Number(userRow.id),
      actorLabel: userRow.username,
      action: 'LOGIN_BERHASIL',
      entityType: 'sessions',
      entityId: Number(userRow.id),
      outcome: 'berhasil',
      summary: `Pengguna ${userRow.username} berhasil masuk ke dashboard internal.`,
    });

    const user = await loadAuthUser(pgDb, Number(userRow.id));
    res.json({ token: rawToken, user });
  } catch (err) {
    console.error('[login]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memproses login.' });
  }
});

const firebaseLoginSchema = z.object({
  idToken: z.string().min(20, 'Token Firebase tidak valid.'),
});

authRoutes.post('/firebase-login', async (req, res) => {
  const parsed = firebaseLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Token Google tidak valid.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(parsed.data.idToken);
    if (!decoded.email || decoded.email_verified !== true) {
      res.status(403).json({ error: 'Akun Google harus memiliki email terverifikasi.' });
      return;
    }

    const emailLower = decoded.email.toLowerCase();
    await ensureSeedData();

    const outcome = await withTransaction(async (tx) => {
      let existingUser = await tx.queryOne<{
        id: number;
        username: string;
        email: string | null;
        status: string;
        firebase_uid: string | null;
      }>(
        `SELECT id, username, email, status, firebase_uid
         FROM users
         WHERE firebase_uid = ? OR lower(email) = ?
         LIMIT 1`,
        [decoded.uid, emailLower]
      );

      if (!existingUser && emailLower === 'spkadpd9jember2025@gmail.com') {
        const unlinkedSuperadmin = await tx.queryOne<{
          id: number;
          username: string;
          email: string | null;
          status: string;
          firebase_uid: string | null;
        }>(
          `SELECT u.id, u.username, u.email, u.status, u.firebase_uid
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE lower(u.username) = 'superadmin'
             AND r.code = 'superadmin'
             AND u.email IS NULL
             AND u.firebase_uid IS NULL
           LIMIT 1`
        );
        if (unlinkedSuperadmin) {
          await tx.exec(
            `UPDATE users SET email = ?, firebase_uid = ?, updated_at = ? WHERE id = ?`,
            [emailLower, decoded.uid, nowSqlTimestamp(), Number(unlinkedSuperadmin.id)]
          );
          existingUser = {
            ...unlinkedSuperadmin,
            email: emailLower,
            firebase_uid: decoded.uid,
          };
        }
      }

      let userId: number;
      let usernameLabel: string;

      if (!existingUser) {
        const totalUsersRow = await tx.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM users`);
        if (Number(totalUsersRow?.cnt ?? 0) === 0) {
          const baseUsername = 'superadmin';
          const randomPassHash = hashPassword(generateRandomToken(24));
          userId = await tx.insertReturningId(
            `INSERT INTO users (firebase_uid, username, email, password_hash, primary_unit_id, status, must_change_password)
             VALUES (?, ?, ?, ?, 1, 'aktif', 0)`,
            [decoded.uid, baseUsername, emailLower, randomPassHash]
          );
          const superadminRole = await tx.queryOne<{ id: number }>(`SELECT id FROM roles WHERE code = 'superadmin'`);
          if (!superadminRole) throw new Error('ROLE_MISSING');
          await tx.exec(
            `INSERT INTO user_roles (user_id, role_id, unit_id, period_id) VALUES (?, ?, 1, 1)`,
            [userId, Number(superadminRole.id)]
          );
          usernameLabel = baseUsername;

          await writeAuditLog(tx, {
            actorUserId: userId,
            actorLabel: usernameLabel,
            action: 'KLAIM_SUPERADMIN_GOOGLE',
            entityType: 'users',
            entityId: userId,
            unitId: 1,
            outcome: 'berhasil',
            summary: `Akun pengelola awal (${emailLower}) diaktifkan melalui Google Sign-In.`,
          });
        } else {
          return { notRegistered: true as const };
        }
      } else {
        if (existingUser.status !== 'aktif') {
          return { inactive: true as const };
        }
        userId = Number(existingUser.id);
        usernameLabel = existingUser.username;
        if (!existingUser.firebase_uid || !existingUser.email) {
          await tx.exec(`UPDATE users SET firebase_uid = COALESCE(firebase_uid, ?), email = COALESCE(email, ?), updated_at = ? WHERE id = ?`, [
            decoded.uid,
            emailLower,
            nowSqlTimestamp(),
            userId,
          ]);
        }
      }

      const rawToken = generateRandomToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = '2099-12-31T23:59:59.000Z';
      await tx.exec(
        `INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)`,
        [userId, tokenHash, expiresAt, req.ip || null, req.headers['user-agent'] || null]
      );

      await writeAuditLog(tx, {
        actorUserId: userId,
        actorLabel: usernameLabel,
        action: 'LOGIN_GOOGLE_BERHASIL',
        entityType: 'sessions',
        entityId: userId,
        outcome: 'berhasil',
        summary: `Pengguna ${usernameLabel} (${emailLower}) masuk menggunakan Google.`,
      });

      return { ok: true as const, userId, rawToken };
    });

    if ('notRegistered' in outcome) {
      res.status(403).json({
        error: `Email Google (${emailLower}) belum terdaftar di akun internal SISPKA. Hubungi admin untuk mendaftarkan email ini atau masuk dengan nama pengguna & kata sandi.`,
      });
      return;
    }

    if ('inactive' in outcome) {
      res.status(403).json({ error: 'Akun belum aktif atau telah dinonaktifkan oleh pengelola.' });
      return;
    }

    const user = await loadAuthUser(pgDb, outcome.userId);
    res.json({ token: outcome.rawToken, user });
  } catch (err) {
    console.error('[firebase-login]', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Verifikasi login Google gagal. Silakan coba lagi.' });
  }
});

authRoutes.post('/logout', requireAuth, async (req, res) => {
  try {
    if (req.sessionTokenHash) {
      await pgDb.exec(`UPDATE sessions SET revoked_at = ? WHERE token_hash = ?`, [
        nowSqlTimestamp(),
        req.sessionTokenHash,
      ]);
    }
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'LOGOUT',
      entityType: 'sessions',
      outcome: 'berhasil',
      summary: `Pengguna ${req.authUser!.username} keluar dari dashboard internal.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[logout]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memproses logout.' });
  }
});

authRoutes.get('/me', requireAuth, async (req, res) => {
  try {
    const unreadRow = await pgDb.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0`,
      [req.authUser!.id]
    );
    res.json({
      user: req.authUser,
      unreadNotifications: Number(unreadRow?.cnt ?? 0),
    });
  } catch (err) {
    console.error('[me]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat profil sesi.' });
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'Kata sandi baru minimal 8 karakter.').max(128),
});

authRoutes.post('/change-password', requireAuth, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid.' });
    return;
  }

  try {
    const row = await pgDb.queryOne<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = ?`,
      [req.authUser!.id]
    );
    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Kata sandi saat ini tidak sesuai.' });
      return;
    }

    const newHash = hashPassword(parsed.data.newPassword);
    await pgDb.exec(
      `UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`,
      [newHash, nowSqlTimestamp(), req.authUser!.id]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_KATA_SANDI',
      entityType: 'users',
      entityId: req.authUser!.id,
      outcome: 'berhasil',
      summary: 'Pengguna memperbarui kata sandi akun.',
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[change-password]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui kata sandi.' });
  }
});

const resetWithTokenSchema = z.object({
  username: z.string().trim().min(1),
  resetToken: z.string().trim().min(8),
  newPassword: z.string().min(8, 'Kata sandi baru minimal 8 karakter.').max(128),
});

authRoutes.post('/reset-with-token', async (req, res) => {
  const parsed = resetWithTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid.' });
    return;
  }

  try {
    const userRow = await pgDb.queryOne<{ id: number; username: string }>(
      `SELECT id, username FROM users WHERE lower(username) = ?`,
      [parsed.data.username.toLowerCase()]
    );

    if (!userRow) {
      res.status(400).json({ error: 'Token pemulihan tidak valid atau kedaluwarsa.' });
      return;
    }

    const tokenHash = sha256Hex(parsed.data.resetToken);
    const tokenRow = await pgDb.queryOne<{ id: number; expires_at: string; used_at: string | null }>(
      `SELECT id, expires_at, used_at
       FROM password_reset_tokens
       WHERE user_id = ? AND token_hash = ?`,
      [Number(userRow.id), tokenHash]
    );

    if (!tokenRow || tokenRow.used_at || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      res.status(400).json({ error: 'Token pemulihan tidak valid atau kedaluwarsa.' });
      return;
    }

    const newHash = hashPassword(parsed.data.newPassword);
    const ts = nowSqlTimestamp();
    await withTransaction(async (tx) => {
      await tx.exec(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`, [
        ts,
        Number(tokenRow.id),
      ]);
      await tx.exec(
        `UPDATE users SET password_hash = ?, must_change_password = 0, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`,
        [newHash, ts, Number(userRow.id)]
      );
      await tx.exec(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, [
        ts,
        Number(userRow.id),
      ]);
      await writeAuditLog(tx, {
        actorUserId: Number(userRow.id),
        actorLabel: userRow.username,
        action: 'RESET_AKSES_TOKEN',
        entityType: 'users',
        entityId: Number(userRow.id),
        outcome: 'berhasil',
        summary: `Kata sandi pengguna ${userRow.username} berhasil dipulihkan dengan token satu kali pakai.`,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[reset-with-token]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memulihkan kata sandi.' });
  }
});

// ==========================================
// PROFIL SAYA (BIODATA & FOTO PROFIL CLOUD SQL)
// ==========================================

authRoutes.get('/profile', requireAuth, async (req, res) => {
  try {
    let member: Record<string, unknown> | null = null;
    if (req.authUser!.memberId) {
      const row = await pgDb.queryOne<Record<string, unknown>>(
        `SELECT m.id, m.internal_code, m.official_number_placeholder, m.full_name, m.unit_id,
                m.membership_status, m.join_date, m.email_private, m.phone_private,
                m.address_private, m.job_position, m.birth_date, m.work_unit,
                ou.name AS unit_name, ou.code AS unit_code
         FROM members m
         LEFT JOIN organizational_units ou ON ou.id = m.unit_id
         WHERE m.id = ?`,
        [req.authUser!.memberId]
      );
      member = row || null;
    }
    res.json({
      user: req.authUser,
      member,
    });
  } catch (err) {
    console.error('[GET /profile]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat data profil akun.' });
  }
});

const updateProfileSchema = z.object({
  email: z.string().trim().email('Format email tidak valid.').optional().or(z.literal('')),
  fullName: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter.').max(120).optional(),
  phone: z.string().trim().max(40).optional().or(z.literal('')),
  address: z.string().trim().max(300).optional().or(z.literal('')),
  birthDate: z.string().trim().max(30).optional().or(z.literal('')),
  workUnit: z.string().trim().max(120).optional().or(z.literal('')),
  jobPosition: z.string().trim().max(120).optional().or(z.literal('')),
});

authRoutes.put('/profile', requireAuth, async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data profil tidak valid.' });
    return;
  }

  const d = parsed.data;
  const userId = req.authUser!.id;
  const memberId = req.authUser!.memberId;
  const ts = nowSqlTimestamp();

  try {
    const nextEmail = d.email !== undefined ? (d.email ? d.email.toLowerCase() : null) : req.authUser!.email;

    if (nextEmail) {
      const conflict = await pgDb.queryOne<{ id: number }>(
        `SELECT id FROM users WHERE lower(email) = ? AND id != ?`,
        [nextEmail, userId]
      );
      if (conflict) {
        res.status(409).json({ error: 'Email tersebut sudah digunakan oleh akun lain.' });
        return;
      }
    }

    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE users SET email = ?, updated_at = ? WHERE id = ?`,
        [nextEmail, ts, userId]
      );

      if (memberId) {
        const existingMember = await tx.queryOne<{
          full_name: string;
          email_private: string | null;
          phone_private: string | null;
          address_private: string | null;
          birth_date: string | null;
          work_unit: string | null;
          job_position: string | null;
        }>(
          `SELECT full_name, email_private, phone_private, address_private, birth_date, work_unit, job_position
           FROM members WHERE id = ?`,
          [memberId]
        );

        if (existingMember) {
          await tx.exec(
            `UPDATE members
             SET full_name = ?,
                 email_private = ?,
                 phone_private = ?,
                 address_private = ?,
                 birth_date = ?,
                 work_unit = ?,
                 job_position = ?,
                 updated_at = ?,
                 updated_by = ?
             WHERE id = ?`,
            [
              d.fullName !== undefined && d.fullName.length >= 2 ? d.fullName : existingMember.full_name,
              d.email !== undefined ? (d.email ? d.email.toLowerCase() : null) : existingMember.email_private,
              d.phone !== undefined ? (d.phone || null) : existingMember.phone_private,
              d.address !== undefined ? (d.address || null) : existingMember.address_private,
              d.birthDate !== undefined ? (d.birthDate || null) : existingMember.birth_date,
              d.workUnit !== undefined ? (d.workUnit || null) : existingMember.work_unit,
              d.jobPosition !== undefined ? (d.jobPosition || null) : existingMember.job_position,
              ts,
              userId,
              memberId,
            ]
          );
        }
      }

      await writeAuditLog(tx, {
        actorUserId: userId,
        actorLabel: req.authUser!.username,
        action: 'UBAH_PROFIL_SAYA',
        entityType: memberId ? 'members' : 'users',
        entityId: memberId ?? userId,
        unitId: req.authUser!.primaryUnitId,
        outcome: 'berhasil',
        summary: `Pengguna ${req.authUser!.username} memperbarui biodata profil sendiri${memberId ? ' (tersinkron ke Data Anggota)' : ''}.`,
      });
    });

    const refreshedUser = await loadAuthUser(pgDb, userId);
    let member: Record<string, unknown> | null = null;
    if (memberId) {
      const row = await pgDb.queryOne<Record<string, unknown>>(
        `SELECT m.id, m.internal_code, m.official_number_placeholder, m.full_name, m.unit_id,
                m.membership_status, m.join_date, m.email_private, m.phone_private,
                m.address_private, m.job_position, m.birth_date, m.work_unit,
                ou.name AS unit_name, ou.code AS unit_code
         FROM members m
         LEFT JOIN organizational_units ou ON ou.id = m.unit_id
         WHERE m.id = ?`,
        [memberId]
      );
      member = row || null;
    }

    res.json({ user: refreshedUser, member });
  } catch (err) {
    console.error('[PUT /profile]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan perubahan biodata profil.' });
  }
});

const updateAvatarSchema = z.object({
  avatarDataUrl: z.string().nullable(),
});

authRoutes.put('/profile/avatar', requireAuth, async (req, res) => {
  const parsed = updateAvatarSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data foto profil tidak valid.' });
    return;
  }

  const raw = parsed.data.avatarDataUrl;
  if (raw !== null) {
    if (!isValidPortalImageDataUrl(raw)) {
      res.status(400).json({ error: 'Foto profil harus berformat JPG, PNG, atau WEBP yang valid.' });
      return;
    }
    const bytes = estimateDataUrlBytes(raw);
    if (bytes <= 0 || bytes > MAX_PORTAL_IMAGE_BYTES) {
      res.status(400).json({ error: 'Ukuran foto profil maksimal 1 MB.' });
      return;
    }
  }

  try {
    const userId = req.authUser!.id;
    const memberId = req.authUser!.memberId;
    const ts = nowSqlTimestamp();
    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE users SET avatar_data_url = ?, updated_at = ? WHERE id = ?`,
        [raw, ts, userId]
      );
      if (memberId) {
        await tx.exec(
          `UPDATE members SET avatar_data_url = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
          [raw, ts, userId, memberId]
        );
      }
      await writeAuditLog(tx, {
        actorUserId: userId,
        actorLabel: req.authUser!.username,
        action: raw ? 'UBAH_FOTO_PROFIL' : 'HAPUS_FOTO_PROFIL',
        entityType: memberId ? 'members' : 'users',
        entityId: memberId ?? userId,
        unitId: req.authUser!.primaryUnitId,
        outcome: 'berhasil',
        summary: raw
          ? `Pengguna ${req.authUser!.username} memperbarui foto profil (tersinkron di Profil Saya, Manajemen Data & Struktur Organisasi).`
          : `Pengguna ${req.authUser!.username} menghapus foto profil.`,
      });
    });

    const refreshedUser = await loadAuthUser(pgDb, userId);
    res.json({ user: refreshedUser });
  } catch (err) {
    console.error('[PUT /profile/avatar]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan foto profil.' });
  }
});
