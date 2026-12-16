import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { isUniqueViolation, nowSqlTimestamp, pgDb, withTransaction } from '../pgDb';
import { requireAuth, requirePermission } from '../authMiddleware';
import {
  canAccessUnit,
  cleanPlaceholderLabel,
  getAssignedUnitIds,
  hasGlobalDpdScope,
  hasPermission,
} from '../domainLogic';
import { generateRandomCode, generateRandomToken, hashPassword, sha256Hex } from '../security';
import { createInternalNotification, writeAuditLog } from '../audit';
import {
  findDuplicateMemberCode,
  getMemberDisplayCode,
  normalizeMemberNumber,
  type MemberCodeCandidate,
} from '../../shared/memberCode';
import {
  buildMemberExportFilename,
  buildNominatifHeader,
  EMPTY_WORK_UNIT_FILTER,
  formatBirthDateDDMMYYYY,
} from '../../shared/memberExport';
import { buildUnitCodeFromName } from '../../shared/memberImport';
import {
  estimateDataUrlBytes,
  isValidPortalImageDataUrl,
  MAX_GALLERY_VISIBLE,
  MAX_PORTAL_IMAGE_BYTES,
  type PortalGalleryEntry,
  type PortalVisualConfig,
} from '../../shared/portalVisual';

export const adminRoutes = Router();
adminRoutes.use(requireAuth);

adminRoutes.get('/dashboard-summary', async (req, res) => {
  try {
    const ctx = req.accessCtx!;
    const isGlobal = hasGlobalDpdScope(ctx);
    const unitIds = getAssignedUnitIds(ctx);

    const activePeriod = await pgDb.queryOne(
      `SELECT * FROM leadership_periods WHERE status = 'aktif' ORDER BY id DESC LIMIT 1`
    );

    const unitFilterSql = isGlobal
      ? '1=1'
      : unitIds.length > 0
        ? `unit_id IN (${unitIds.map(() => '?').join(',')})`
        : '1=0';
    const unitParams = isGlobal ? [] : unitIds;

    const membersCount = hasPermission(ctx, 'members:view')
      ? Number(
          (
            await pgDb.queryOne<{ cnt: string | number }>(
              `SELECT COUNT(*) AS cnt FROM members WHERE membership_status = 'aktif' AND ${unitFilterSql}`,
              unitParams
            )
          )?.cnt ?? 0
        )
      : null;

    const pendingApprovalsCount = hasPermission(ctx, 'content:approve')
      ? Number(
          (
            await pgDb.queryOne<{ cnt: string | number }>(
              `SELECT COUNT(*) AS cnt FROM contents WHERE status = 'menunggu_persetujuan' AND ${unitFilterSql}`,
              unitParams
            )
          )?.cnt ?? 0
        )
      : null;

    const activeElectionsCount = hasPermission(ctx, 'elections:view')
      ? Number(
          (await pgDb.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM elections WHERE status = 'aktif'`))
            ?.cnt ?? 0
        )
      : null;

    const openMeetingsCount = hasPermission(ctx, 'meetings:view')
      ? Number(
          (
            await pgDb.queryOne<{ cnt: string | number }>(
              `SELECT COUNT(*) AS cnt FROM meetings WHERE status IN ('dijadwalkan', 'berlangsung') AND ${unitFilterSql}`,
              unitParams
            )
          )?.cnt ?? 0
        )
      : null;

    const openActionItems = Number(
      (
        await pgDb.queryOne<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt FROM action_items WHERE status IN ('terbuka', 'dikerjakan') AND (assigned_user_id = ? OR ${unitFilterSql})`,
          [req.authUser!.id, ...unitParams]
        )
      )?.cnt ?? 0
    );

    const unreadNotifications = Number(
      (
        await pgDb.queryOne<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0`,
          [req.authUser!.id]
        )
      )?.cnt ?? 0
    );

    const roadmapCfg = await pgDb.queryOne<{ value_json: string }>(
      `SELECT value_json FROM system_configs WHERE key = 'roadmap_status'`
    );

    res.json({
      activePeriod: activePeriod || null,
      metrics: {
        membersCount,
        pendingApprovalsCount,
        activeElectionsCount,
        openMeetingsCount,
        openActionItems,
        unreadNotifications,
      },
      roadmap: roadmapCfg ? JSON.parse(roadmapCfg.value_json) : null,
    });
  } catch (err) {
    console.error('[GET /dashboard-summary]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat ringkasan dashboard.' });
  }
});

// --- UNITS ---
adminRoutes.get('/units', requirePermission('units:view', 'dashboard:view'), async (_req, res) => {
  try {
    const rows = await pgDb.queryAll(
      `SELECT * FROM organizational_units ORDER BY CASE WHEN unit_type = 'DPD' THEN 0 ELSE 1 END, id ASC`
    );
    res.json({ units: rows });
  } catch (err) {
    console.error('[GET /units]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar unit organisasi.' });
  }
});

const unitSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(3).max(120),
  unit_type: z.enum(['DPD', 'DPC']).default('DPC'),
  status: z.enum(['aktif', 'nonaktif', 'placeholder']).default('aktif'),
  is_public_visible: z.boolean().default(true),
  is_dummy: z.boolean().default(false),
  address_placeholder: z.string().trim().max(240).optional(),
  contact_placeholder: z.string().trim().max(240).optional(),
  description: z.string().trim().max(500).optional(),
});

adminRoutes.post('/units', requirePermission('units:manage'), async (req, res) => {
  if (!hasGlobalDpdScope(req.accessCtx!)) {
    res.status(403).json({ error: 'Hanya pengelola tingkat DPD yang dapat menambah unit organisasi.' });
    return;
  }
  const parsed = unitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data unit tidak valid.' });
    return;
  }
  const d = parsed.data;
  try {
    const unitId = await pgDb.insertReturningId(
      `INSERT INTO organizational_units
       (code, name, unit_type, parent_unit_id, status, is_public_visible, is_dummy, address_placeholder, contact_placeholder, description)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.code.toUpperCase(),
        d.name,
        d.unit_type,
        d.unit_type === 'DPC' ? 1 : null,
        d.status,
        d.is_public_visible ? 1 : 0,
        d.is_dummy ? 1 : 0,
        d.address_placeholder || null,
        d.contact_placeholder || null,
        d.description || null,
      ]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'TAMBAH_UNIT',
      entityType: 'organizational_units',
      entityId: unitId,
      unitId,
      outcome: 'berhasil',
      summary: `Unit ${d.name} (${d.code.toUpperCase()}) ditambahkan.`,
    });
    res.status(201).json({ id: unitId });
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: 'Kode unit sudah terdaftar.' });
      return;
    }
    console.error('[POST /units]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menambahkan unit organisasi.' });
  }
});

adminRoutes.put('/units/:id', requirePermission('units:manage'), async (req, res) => {
  const unitId = Number(req.params.id);
  if (!canAccessUnit(req.accessCtx!, unitId)) {
    res.status(403).json({ error: 'Tidak memiliki izin untuk mengubah unit ini.' });
    return;
  }
  const parsed = unitSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data unit tidak valid.' });
    return;
  }
  try {
    const existing = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM organizational_units WHERE id = ?`,
      [unitId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Unit tidak ditemukan.' });
      return;
    }
    const d = parsed.data;
    const nextCode = d.code ? d.code.toUpperCase() : String(existing.code);
    try {
      await pgDb.exec(
        `UPDATE organizational_units
         SET code = ?, name = ?, status = ?, is_public_visible = ?, is_dummy = ?, address_placeholder = ?, contact_placeholder = ?, description = ?, updated_at = ?
         WHERE id = ?`,
        [
          nextCode,
          d.name ?? existing.name,
          d.status ?? existing.status,
          d.is_public_visible !== undefined ? (d.is_public_visible ? 1 : 0) : existing.is_public_visible,
          d.is_dummy !== undefined ? (d.is_dummy ? 1 : 0) : existing.is_dummy,
          d.address_placeholder !== undefined ? d.address_placeholder || null : existing.address_placeholder,
          d.contact_placeholder !== undefined ? d.contact_placeholder || null : existing.contact_placeholder,
          d.description !== undefined ? d.description || null : existing.description,
          nowSqlTimestamp(),
          unitId,
        ]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: 'Kode unit sudah digunakan oleh unit lain.' });
        return;
      }
      throw err;
    }

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_UNIT',
      entityType: 'organizational_units',
      entityId: unitId,
      unitId,
      outcome: 'berhasil',
      summary: `Profil unit #${unitId} (${d.name ?? String(existing.name)}) diperbarui.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /units/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui unit organisasi.' });
  }
});

adminRoutes.delete('/units/:id', requirePermission('units:manage'), async (req, res) => {
  if (!hasGlobalDpdScope(req.accessCtx!)) {
    res.status(403).json({ error: 'Hanya pengelola tingkat DPD yang dapat menghapus unit DPC.' });
    return;
  }
  const unitId = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{ id: number; name: string; unit_type: string }>(
      `SELECT * FROM organizational_units WHERE id = ?`,
      [unitId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Unit tidak ditemukan.' });
      return;
    }
    if (existing.unit_type === 'DPD') {
      res.status(400).json({ error: 'Unit induk DPD 9 JEMBER tidak dapat dihapus.' });
      return;
    }

    const refTables = [
      { table: 'members', label: 'anggota' },
      { table: 'contents', label: 'publikasi/konten' },
      { table: 'financial_transactions', label: 'transaksi keuangan' },
      { table: 'correspondence', label: 'surat-menyurat' },
      { table: 'meetings', label: 'rapat' },
      { table: 'action_items', label: 'tindak lanjut' },
    ];
    const blockers: string[] = [];
    for (const r of refTables) {
      const cntRow = await pgDb.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM ${r.table} WHERE unit_id = ?`,
        [unitId]
      );
      const cnt = Number(cntRow?.cnt ?? 0);
      if (cnt > 0) blockers.push(`${cnt} ${r.label}`);
    }
    if (blockers.length > 0) {
      res.status(409).json({
        error: `Unit "${existing.name}" masih memiliki data terkait (${blockers.join(', ')}). Ubah status menjadi Nonaktif bila tidak lagi digunakan.`,
      });
      return;
    }

    await pgDb.exec(`DELETE FROM organizational_units WHERE id = ?`, [unitId]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_UNIT',
      entityType: 'organizational_units',
      entityId: unitId,
      unitId: 1,
      outcome: 'berhasil',
      summary: `Unit DPC "${existing.name}" dihapus.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /units/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus unit organisasi.' });
  }
});

// --- PERIODS & APPOINTMENTS ---
adminRoutes.get('/periods', async (_req, res) => {
  try {
    const periods = await pgDb.queryAll(
      `SELECT lp.*, COALESCE(lp.unit_id, 1) AS unit_id, ou.name AS unit_name, ou.unit_type, ou.code AS unit_code
       FROM leadership_periods lp
       LEFT JOIN organizational_units ou ON ou.id = COALESCE(lp.unit_id, 1)
       ORDER BY CASE WHEN ou.unit_type = 'DPD' THEN 0 ELSE 1 END, ou.name ASC, lp.start_date DESC, lp.id DESC`
    );
    res.json({ periods });
  } catch (err) {
    console.error('[GET /periods]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar periode.' });
  }
});

const periodSchema = z.object({
  name: z.string().trim().min(3).max(120),
  unit_id: z.coerce.number().int().positive().default(1),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['draft', 'aktif', 'selesai']).default('draft'),
  notes: z.string().trim().max(400).optional(),
  is_placeholder: z.boolean().default(false),
});

adminRoutes.post('/periods', requirePermission('periods:manage'), async (req, res) => {
  const parsed = periodSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format periode atau rentang tanggal tidak valid (YYYY-MM-DD).' });
    return;
  }
  const d = parsed.data;
  if (!hasGlobalDpdScope(req.accessCtx!) && !canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Anda hanya dapat menetapkan periode untuk unit Anda sendiri.' });
    return;
  }
  if (d.end_date <= d.start_date) {
    res.status(400).json({ error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' });
    return;
  }

  try {
    const unitRow = await pgDb.queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM organizational_units WHERE id = ?`,
      [d.unit_id]
    );
    if (!unitRow) {
      res.status(400).json({ error: 'Unit organisasi tidak ditemukan.' });
      return;
    }

    if (d.status === 'aktif') {
      const activeConflict = await pgDb.queryOne<{ id: number; name: string }>(
        `SELECT id, name FROM leadership_periods WHERE status = 'aktif' AND COALESCE(unit_id, 1) = ?`,
        [d.unit_id]
      );
      if (activeConflict) {
        res.status(409).json({
          error: `Unit ${unitRow.name} sudah memiliki periode aktif (${activeConflict.name}). Selesaikan periode tersebut terlebih dahulu sebelum mengaktifkan periode baru.`,
        });
        return;
      }
    }

    const periodId = await pgDb.insertReturningId(
      `INSERT INTO leadership_periods (name, unit_id, start_date, end_date, status, notes, is_placeholder, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.name,
        d.unit_id,
        d.start_date,
        d.end_date,
        d.status,
        d.notes || null,
        d.is_placeholder ? 1 : 0,
        req.authUser!.id,
      ]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'TAMBAH_PERIODE',
      entityType: 'leadership_periods',
      entityId: periodId,
      unitId: d.unit_id,
      outcome: 'berhasil',
      summary: `Periode "${d.name}" (${unitRow.name}, ${d.status}) dibuat.`,
    });
    res.status(201).json({ id: periodId });
  } catch (err) {
    console.error('[POST /periods]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menambahkan periode.' });
  }
});

adminRoutes.patch('/periods/:id/status', requirePermission('periods:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ status: z.enum(['draft', 'aktif', 'selesai']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status periode tidak valid.' });
    return;
  }
  try {
    const existing = await pgDb.queryOne<{ id: number; name: string; unit_id: number }>(
      `SELECT id, name, COALESCE(unit_id, 1) AS unit_id FROM leadership_periods WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Periode tidak ditemukan.' });
      return;
    }
    if (!hasGlobalDpdScope(req.accessCtx!) && !canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk mengubah periode unit ini.' });
      return;
    }
    if (parsed.data.status === 'aktif') {
      const otherActive = await pgDb.queryOne<{ id: number; name: string; unit_name: string | null }>(
        `SELECT lp.id, lp.name, ou.name AS unit_name
         FROM leadership_periods lp
         LEFT JOIN organizational_units ou ON ou.id = COALESCE(lp.unit_id, 1)
         WHERE lp.status = 'aktif' AND COALESCE(lp.unit_id, 1) = ? AND lp.id != ?`,
        [Number(existing.unit_id), id]
      );
      if (otherActive) {
        res.status(409).json({
          error: `Unit ${otherActive.unit_name || ''} masih memiliki periode aktif "${otherActive.name}". Tutup periode aktif unit tersebut lebih dulu.`,
        });
        return;
      }
    }
    await pgDb.exec(`UPDATE leadership_periods SET status = ?, updated_at = ? WHERE id = ?`, [
      parsed.data.status,
      nowSqlTimestamp(),
      id,
    ]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_STATUS_PERIODE',
      entityType: 'leadership_periods',
      entityId: id,
      unitId: Number(existing.unit_id),
      outcome: 'berhasil',
      summary: `Status periode #${id} diubah menjadi ${parsed.data.status}.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /periods/:id/status]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mengubah status periode.' });
  }
});

adminRoutes.put('/periods/:id', requirePermission('periods:manage'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{
      id: number;
      name: string;
      unit_id: number;
      status: string;
      start_date: string;
      end_date: string;
      notes: string | null;
      is_placeholder: number;
    }>(`SELECT *, COALESCE(unit_id, 1) AS unit_id FROM leadership_periods WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json({ error: 'Periode tidak ditemukan.' });
      return;
    }
    if (!hasGlobalDpdScope(req.accessCtx!) && !canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk mengubah periode unit ini.' });
      return;
    }
    const parsed = periodSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Format periode atau rentang tanggal tidak valid (YYYY-MM-DD).' });
      return;
    }
    const d = parsed.data;
    const nextUnitId = d.unit_id ?? Number(existing.unit_id);
    if (!hasGlobalDpdScope(req.accessCtx!) && !canAccessUnit(req.accessCtx!, nextUnitId)) {
      res.status(403).json({ error: 'Anda tidak dapat memindahkan periode ke unit lain.' });
      return;
    }
    const nextStart = d.start_date ?? existing.start_date;
    const nextEnd = d.end_date ?? existing.end_date;
    if (nextEnd <= nextStart) {
      res.status(400).json({ error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' });
      return;
    }

    if (existing.status === 'aktif' && nextUnitId !== Number(existing.unit_id)) {
      const conflict = await pgDb.queryOne<{ id: number; name: string }>(
        `SELECT id, name FROM leadership_periods WHERE status = 'aktif' AND COALESCE(unit_id, 1) = ? AND id != ?`,
        [nextUnitId, id]
      );
      if (conflict) {
        res.status(409).json({
          error: `Unit tujuan sudah memiliki periode aktif (${conflict.name}).`,
        });
        return;
      }
    }

    await pgDb.exec(
      `UPDATE leadership_periods
       SET name = ?, unit_id = ?, start_date = ?, end_date = ?, notes = ?, is_placeholder = ?, updated_at = ?
       WHERE id = ?`,
      [
        d.name ?? existing.name,
        nextUnitId,
        nextStart,
        nextEnd,
        d.notes !== undefined ? d.notes || null : existing.notes,
        d.is_placeholder !== undefined ? (d.is_placeholder ? 1 : 0) : existing.is_placeholder,
        nowSqlTimestamp(),
        id,
      ]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_PERIODE',
      entityType: 'leadership_periods',
      entityId: id,
      unitId: nextUnitId,
      outcome: 'berhasil',
      summary: `Periode "${d.name ?? existing.name}" diperbarui.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /periods/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui periode.' });
  }
});

adminRoutes.delete('/periods/:id', requirePermission('periods:manage'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{ id: number; name: string; status: string; unit_id: number }>(
      `SELECT *, COALESCE(unit_id, 1) AS unit_id FROM leadership_periods WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Periode tidak ditemukan.' });
      return;
    }
    if (!hasGlobalDpdScope(req.accessCtx!) && !canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk menghapus periode unit ini.' });
      return;
    }
    if (existing.status === 'aktif') {
      res.status(409).json({ error: 'Periode yang sedang aktif tidak dapat dihapus. Tandai selesai terlebih dahulu.' });
      return;
    }

    await pgDb.exec(`DELETE FROM leadership_periods WHERE id = ?`, [id]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_PERIODE',
      entityType: 'leadership_periods',
      entityId: id,
      unitId: Number(existing.unit_id),
      outcome: 'berhasil',
      summary: `Periode "${existing.name}" dihapus.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /periods/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus periode.' });
  }
});

adminRoutes.get('/appointments', requirePermission('members:view', 'units:view'), async (req, res) => {
  try {
    const periodId = req.query.periodId ? Number(req.query.periodId) : null;
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    if (!hasGlobalDpdScope(req.accessCtx!)) {
      const unitIds = getAssignedUnitIds(req.accessCtx!);
      if (unitIds.length === 0) {
        res.json({ appointments: [] });
        return;
      }
      where.push(`a.unit_id IN (${unitIds.map(() => '?').join(',')})`);
      params.push(...unitIds);
    }
    if (periodId) {
      where.push(`a.period_id = ?`);
      params.push(periodId);
    }
    if (unitId) {
      where.push(`a.unit_id = ?`);
      params.push(unitId);
    }

    const rows = await pgDb.queryAll(
      `SELECT a.*, m.full_name, m.internal_code, m.official_number_placeholder, ou.name AS unit_name, ou.unit_type, lp.name AS period_name
       FROM appointments a
       JOIN members m ON m.id = a.member_id
       JOIN organizational_units ou ON ou.id = a.unit_id
       JOIN leadership_periods lp ON lp.id = a.period_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.period_id DESC, a.id DESC`,
      params
    );
    res.json({ appointments: rows });
  } catch (err) {
    console.error('[GET /appointments]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat data penugasan jabatan.' });
  }
});

const appointmentSchema = z.object({
  member_id: z.number().int().positive(),
  unit_id: z.number().int().positive(),
  period_id: z.number().int().positive(),
  position_title: z.string().trim().min(2).max(120),
  position_group: z
    .enum([
      'ketua',
      'wakil_ketua',
      'sekretaris',
      'bendahara',
      'pengurus',
      'pimpinan',
      'sekretariat',
      'koorbid_roadmap',
    ])
    .default('pengurus'),
  is_public_visible: z.boolean().default(false),
  is_dummy: z.boolean().default(false),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

adminRoutes.post('/appointments', requirePermission('periods:manage', 'units:manage'), async (req, res) => {
  const parsed = appointmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data penugasan tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak menetapkan penugasan di unit ini.' });
    return;
  }
  try {
    const id = await pgDb.insertReturningId(
      `INSERT INTO appointments
       (member_id, unit_id, period_id, position_title, position_group, is_public_visible, is_dummy, start_date, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aktif', ?)`,
      [
        d.member_id,
        d.unit_id,
        d.period_id,
        d.position_title,
        d.position_group,
        d.is_public_visible ? 1 : 0,
        d.is_dummy ? 1 : 0,
        d.start_date,
        req.authUser!.id,
      ]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'TAMBAH_PENUGASAN',
      entityType: 'appointments',
      entityId: id,
      unitId: d.unit_id,
      outcome: 'berhasil',
      summary: `Penugasan jabatan "${d.position_title}" dicatat pada periode #${d.period_id}.`,
    });
    res.status(201).json({ id });
  } catch (err) {
    console.error('[POST /appointments]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menambahkan penugasan jabatan.' });
  }
});

adminRoutes.put('/appointments/:id', requirePermission('periods:manage', 'units:manage'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM appointments WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Data penugasan jabatan tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Tidak berhak mengubah penugasan di unit lain.' });
      return;
    }
    const parsed = appointmentSchema
      .extend({ status: z.enum(['aktif', 'selesai']).optional() })
      .partial()
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data penugasan tidak valid.' });
      return;
    }
    const d = parsed.data;
    if (d.unit_id && !canAccessUnit(req.accessCtx!, d.unit_id)) {
      res.status(403).json({ error: 'Tidak berhak memindahkan penugasan ke unit tersebut.' });
      return;
    }

    await pgDb.exec(
      `UPDATE appointments
       SET member_id = ?, unit_id = ?, period_id = ?, position_title = ?, position_group = ?,
           is_public_visible = ?, is_dummy = ?, start_date = ?, status = ?
       WHERE id = ?`,
      [
        d.member_id ?? existing.member_id,
        d.unit_id ?? existing.unit_id,
        d.period_id ?? existing.period_id,
        d.position_title ?? existing.position_title,
        d.position_group ?? existing.position_group,
        d.is_public_visible !== undefined ? (d.is_public_visible ? 1 : 0) : existing.is_public_visible,
        d.is_dummy !== undefined ? (d.is_dummy ? 1 : 0) : existing.is_dummy,
        d.start_date ?? existing.start_date,
        d.status ?? existing.status,
        id,
      ]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_PENUGASAN',
      entityType: 'appointments',
      entityId: id,
      unitId: Number(d.unit_id ?? existing.unit_id),
      outcome: 'berhasil',
      summary: `Penugasan jabatan #${id} (${d.position_title ?? String(existing.position_title)}) diperbarui.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /appointments/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui penugasan jabatan.' });
  }
});

adminRoutes.delete('/appointments/:id', requirePermission('periods:manage', 'units:manage'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{ id: number; unit_id: number; position_title: string }>(
      `SELECT * FROM appointments WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Data penugasan jabatan tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Tidak berhak menghapus penugasan di unit lain.' });
      return;
    }

    await pgDb.exec(`DELETE FROM appointments WHERE id = ?`, [id]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_PENUGASAN',
      entityType: 'appointments',
      entityId: id,
      unitId: Number(existing.unit_id),
      outcome: 'berhasil',
      summary: `Penugasan jabatan "${existing.position_title}" dihapus.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /appointments/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus penugasan jabatan.' });
  }
});

// --- MEMBERS (SEPARATE FROM ACCOUNTS) ---
adminRoutes.get('/members', requirePermission('members:view'), async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;
    const status = typeof req.query.status === 'string' ? req.query.status : '';

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    if (!hasGlobalDpdScope(req.accessCtx!)) {
      const unitIds = getAssignedUnitIds(req.accessCtx!);
      if (unitIds.length === 0) {
        res.json({ members: [] });
        return;
      }
      where.push(`m.unit_id IN (${unitIds.map(() => '?').join(',')})`);
      params.push(...unitIds);
    }
    if (unitId) {
      where.push(`m.unit_id = ?`);
      params.push(unitId);
    }
    if (status) {
      where.push(`m.membership_status = ?`);
      params.push(status);
    }
    if (q) {
      where.push(
        `(m.full_name ILIKE ? OR m.internal_code ILIKE ? OR COALESCE(m.official_number_placeholder, '') ILIKE ? OR ou.name ILIKE ? OR ou.code ILIKE ? OR COALESCE(m.job_position, '') ILIKE ? OR COALESCE(m.kedudukan, '') ILIKE ? OR COALESCE(m.work_unit, '') ILIKE ?)`
      );
      const likeQ = `%${q}%`;
      params.push(likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ);
    }

    const rows = await pgDb.queryAll(
      `SELECT m.*,
              COALESCE(m.avatar_data_url, u.avatar_data_url) AS avatar_data_url,
              ou.name AS unit_name, ou.unit_type,
              u.id AS account_id, u.username AS account_username, u.status AS account_status
       FROM members m
       JOIN organizational_units ou ON ou.id = m.unit_id
       LEFT JOIN users u ON u.member_id = m.id
       WHERE ${where.join(' AND ')}
       ORDER BY m.id DESC`,
      params
    );
    res.json({ members: rows });
  } catch (err) {
    console.error('[GET /members]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat data anggota.' });
  }
});

adminRoutes.get('/members/export/xlsx', requirePermission('members:view'), async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;
    const workUnit = typeof req.query.workUnit === 'string' ? req.query.workUnit.trim() : '';

    if (unitId !== null && (!Number.isInteger(unitId) || unitId <= 0)) {
      res.status(400).json({ error: 'Filter unit tidak valid.' });
      return;
    }

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    let scopedUnitIds: number[] = [];
    if (!hasGlobalDpdScope(req.accessCtx!)) {
      scopedUnitIds = getAssignedUnitIds(req.accessCtx!);
      if (scopedUnitIds.length === 0) {
        res.status(403).json({ error: 'Tidak ada cakupan unit pada akun Anda.' });
        return;
      }
      if (unitId !== null && !scopedUnitIds.includes(unitId)) {
        res.status(403).json({ error: 'Tidak berhak mengekspor data anggota di luar unit Anda.' });
        return;
      }
      where.push(`m.unit_id IN (${scopedUnitIds.map(() => '?').join(',')})`);
      params.push(...scopedUnitIds);
    }

    let selectedUnitName: string | null = null;
    let selectedUnitType: 'DPD' | 'DPC' | null = null;
    const effectiveUnitId = unitId !== null ? unitId : scopedUnitIds.length === 1 ? scopedUnitIds[0] : null;
    if (unitId !== null) {
      where.push(`m.unit_id = ?`);
      params.push(unitId);
    }
    if (effectiveUnitId !== null) {
      const uRow = await pgDb.queryOne<{ name: string; unit_type: 'DPD' | 'DPC' }>(
        `SELECT name, unit_type FROM organizational_units WHERE id = ?`,
        [effectiveUnitId]
      );
      if (uRow?.name) {
        selectedUnitName = uRow.name;
        selectedUnitType = uRow.unit_type;
      }
    }

    if (workUnit === EMPTY_WORK_UNIT_FILTER) {
      where.push(`COALESCE(TRIM(m.work_unit), '') = ''`);
    } else if (workUnit) {
      where.push(`LOWER(TRIM(COALESCE(m.work_unit, ''))) = LOWER(TRIM(?))`);
      params.push(workUnit);
    }

    if (q) {
      where.push(
        `(m.full_name ILIKE ? OR m.internal_code ILIKE ? OR COALESCE(m.official_number_placeholder, '') ILIKE ? OR ou.name ILIKE ? OR ou.code ILIKE ? OR COALESCE(m.job_position, '') ILIKE ? OR COALESCE(m.kedudukan, '') ILIKE ? OR COALESCE(m.work_unit, '') ILIKE ?)`
      );
      const likeQ = `%${q}%`;
      params.push(likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ, likeQ);
    }

    const rows = await pgDb.queryAll<{
      id: number;
      internal_code: string;
      official_number_placeholder: string | null;
      full_name: string;
      job_position: string | null;
      kedudukan: string | null;
      birth_date: string | null;
      work_unit: string | null;
      unit_name: string;
    }>(
      `SELECT m.id, m.internal_code, m.official_number_placeholder, m.full_name,
              m.job_position, m.kedudukan, m.birth_date, m.work_unit,
              ou.name AS unit_name
       FROM members m
       JOIN organizational_units ou ON ou.id = m.unit_id
       WHERE ${where.join(' AND ')}
       ORDER BY CASE WHEN ou.unit_type = 'DPD' THEN 0 ELSE 1 END, ou.name ASC, m.full_name ASC`,
      params
    );

    const workUnitLabel =
      workUnit === EMPTY_WORK_UNIT_FILTER
        ? 'Belum Diisi'
        : workUnit || 'Semua Unit Kerja';
    const banner = buildNominatifHeader(selectedUnitName, selectedUnitType);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data Anggota');

    const titleRow = ws.addRow([banner.title]);
    ws.mergeCells('A1:H1');
    titleRow.height = 26;
    for (let c = 1; c <= 8; c++) {
      const cell = titleRow.getCell(c);
      cell.font = { name: 'Calibri', bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF182B59' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    const subtitleRow = ws.addRow([banner.subtitle]);
    ws.mergeCells('A2:H2');
    subtitleRow.height = 20;
    for (let c = 1; c <= 8; c++) {
      const cell = subtitleRow.getCell(c);
      cell.font = { name: 'Calibri', italic: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF182B59' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }

    const spacerRow = ws.addRow([]);
    spacerRow.height = 8;

    const headerRow = ws.addRow([
      'No',
      'Nipp',
      'Nama',
      'Jabatan',
      'Kedudukan',
      'Unit Kerja',
      'Tgl Lahir',
      'DPC',
    ]);
    headerRow.height = 24;
    for (let c = 1; c <= 8; c++) {
      const cell = headerRow.getCell(c);
      cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E3A6E' },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    }
    ws.autoFilter = 'A4:H4';

    rows.forEach((m, index) => {
      const dataRow = ws.addRow([
        index + 1,
        getMemberDisplayCode({
          internal_code: m.internal_code,
          official_number_placeholder: m.official_number_placeholder,
        }),
        m.full_name,
        m.job_position || '',
        m.kedudukan || '',
        m.work_unit || '',
        formatBirthDateDDMMYYYY(m.birth_date),
        m.unit_name,
      ]);
      dataRow.height = 20;
      for (let c = 1; c <= 8; c++) {
        const cell = dataRow.getCell(c);
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: c === 1 || c === 2 || c === 7 || c === 8 ? 'center' : 'left',
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
      }
    });

    const widths = [6, 14, 30, 24, 22, 22, 14, 22];
    widths.forEach((w, idx) => {
      ws.getColumn(idx + 1).width = w;
    });

    const filename = buildMemberExportFilename({
      unitLabel: selectedUnitName,
      workUnit: workUnit || null,
    });

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'EKSPOR_ANGGOTA_XLSX',
      entityType: 'members',
      unitId,
      outcome: 'berhasil',
      summary: `Mengekspor ${rows.length} data anggota ke Excel (${selectedUnitName || 'DPD 9 JEMBER'} · ${workUnitLabel}).`,
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[GET /members/export/xlsx]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mengekspor data anggota ke Excel.' });
  }
});

const memberSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama anggota minimal 2 karakter.').max(120),
  official_number_placeholder: z.string().trim().max(60).optional(),
  unit_id: z.number().int().positive(),
  membership_status: z.enum(['calon', 'aktif', 'nonaktif', 'demisioner']).default('aktif'),
  join_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  email_private: z.string().trim().email().optional().or(z.literal('')),
  phone_private: z.string().trim().max(32).optional(),
  address_private: z.string().trim().max(240).optional(),
  job_position: z.string().trim().max(160).optional(),
  kedudukan: z.string().trim().max(160).optional(),
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')).nullable(),
  work_unit: z.string().trim().max(100).optional(),
  is_public_profile: z.boolean().default(false),
  public_display_name: z.string().trim().max(120).optional(),
  public_bio: z.string().trim().max(300).optional(),
  is_dummy: z.boolean().default(false),
});

adminRoutes.post('/members', requirePermission('members:create'), async (req, res) => {
  const parsed = memberSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data anggota tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak menambah anggota untuk unit di luar cakupan Anda.' });
    return;
  }

  try {
    const officialNo = normalizeMemberNumber(d.official_number_placeholder);
    if (officialNo) {
      const candidates = await pgDb.queryAll<MemberCodeCandidate>(
        `SELECT id, internal_code, official_number_placeholder, full_name FROM members`
      );
      const conflict = findDuplicateMemberCode(officialNo, candidates);
      if (conflict) {
        res.status(409).json({
          error: `NIPP "${officialNo}" sudah digunakan sebelumnya. Gunakan NIPP yang berbeda.`,
        });
        return;
      }
    }

    const internalCode = generateRandomCode('MBR');
    let memberId: number;
    try {
      memberId = await pgDb.insertReturningId(
        `INSERT INTO members
         (internal_code, official_number_placeholder, full_name, unit_id, membership_status, join_date,
          email_private, phone_private, address_private, job_position, kedudukan, birth_date, work_unit,
          is_public_profile, public_display_name, public_bio, is_dummy, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          internalCode,
          officialNo,
          d.full_name,
          d.unit_id,
          d.membership_status,
          d.join_date || null,
          d.email_private || null,
          d.phone_private || null,
          d.address_private || null,
          d.job_position || null,
          d.kedudukan || null,
          d.birth_date || null,
          d.work_unit || null,
          d.is_public_profile ? 1 : 0,
          d.public_display_name || null,
          d.public_bio || null,
          d.is_dummy ? 1 : 0,
          req.authUser!.id,
          req.authUser!.id,
        ]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({
          error: `NIPP "${officialNo || internalCode}" sudah digunakan sebelumnya. Gunakan NIPP yang berbeda.`,
        });
        return;
      }
      throw err;
    }

    const displayCode = officialNo || internalCode;
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'TAMBAH_ANGGOTA',
      entityType: 'members',
      entityId: memberId,
      unitId: d.unit_id,
      outcome: 'berhasil',
      summary: `Profil anggota baru (${displayCode}) dicatat.`,
    });
    res.status(201).json({ id: memberId, internalCode, displayCode });
  } catch (err) {
    console.error('[POST /members]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menambahkan profil anggota.' });
  }
});

adminRoutes.put('/members/:id', requirePermission('members:update'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM members WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Profil anggota tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Akses lintas unit ditolak.' });
      return;
    }

    const parsed = memberSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Pembaruan data anggota tidak valid.' });
      return;
    }
    const d = parsed.data;
    if (d.unit_id && !canAccessUnit(req.accessCtx!, d.unit_id)) {
      res.status(403).json({ error: 'Tidak berhak memindahkan anggota ke unit tersebut.' });
      return;
    }

    const nextOfficialNo =
      d.official_number_placeholder !== undefined
        ? normalizeMemberNumber(d.official_number_placeholder)
        : normalizeMemberNumber(existing.official_number_placeholder as string | null);

    if (d.official_number_placeholder !== undefined && nextOfficialNo) {
      const candidates = await pgDb.queryAll<MemberCodeCandidate>(
        `SELECT id, internal_code, official_number_placeholder, full_name FROM members WHERE id != ?`,
        [id]
      );
      const conflict = findDuplicateMemberCode(nextOfficialNo, candidates, id);
      if (conflict) {
        res.status(409).json({
          error: `NIPP "${nextOfficialNo}" sudah digunakan sebelumnya. Gunakan NIPP yang berbeda.`,
        });
        return;
      }
    }

    try {
      await pgDb.exec(
        `UPDATE members
         SET full_name = ?, official_number_placeholder = ?, unit_id = ?, membership_status = ?, join_date = ?,
             email_private = ?, phone_private = ?, address_private = ?, job_position = ?, kedudukan = ?, birth_date = ?, work_unit = ?,
             is_public_profile = ?, public_display_name = ?, public_bio = ?, is_dummy = ?, updated_by = ?, updated_at = ?
         WHERE id = ?`,
        [
          d.full_name ?? existing.full_name,
          nextOfficialNo,
          d.unit_id ?? existing.unit_id,
          d.membership_status ?? existing.membership_status,
          d.join_date !== undefined ? d.join_date || null : existing.join_date,
          d.email_private !== undefined ? d.email_private || null : existing.email_private,
          d.phone_private !== undefined ? d.phone_private || null : existing.phone_private,
          d.address_private !== undefined ? d.address_private || null : existing.address_private,
          d.job_position !== undefined ? d.job_position || null : existing.job_position,
          d.kedudukan !== undefined ? d.kedudukan || null : existing.kedudukan,
          d.birth_date !== undefined ? d.birth_date || null : existing.birth_date,
          d.work_unit !== undefined ? d.work_unit || null : existing.work_unit,
          d.is_public_profile !== undefined ? (d.is_public_profile ? 1 : 0) : existing.is_public_profile,
          d.public_display_name !== undefined ? d.public_display_name || null : existing.public_display_name,
          d.public_bio !== undefined ? d.public_bio || null : existing.public_bio,
          d.is_dummy !== undefined ? (d.is_dummy ? 1 : 0) : existing.is_dummy,
          req.authUser!.id,
          nowSqlTimestamp(),
          id,
        ]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({
          error: `NIPP "${nextOfficialNo || ''}" sudah digunakan sebelumnya. Gunakan NIPP yang berbeda.`,
        });
        return;
      }
      throw err;
    }

    const displayCode = getMemberDisplayCode({
      internal_code: String(existing.internal_code),
      official_number_placeholder: nextOfficialNo,
    });
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_ANGGOTA',
      entityType: 'members',
      entityId: id,
      unitId: Number(d.unit_id ?? existing.unit_id),
      outcome: 'berhasil',
      summary: `Profil anggota #${id} (${d.full_name ?? String(existing.full_name)}, ${displayCode}) diperbarui.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /members/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui profil anggota.' });
  }
});

const importMemberRowSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  nipp: z.string().trim().max(60).optional().default(''),
  job_position: z.string().trim().max(160).optional().default(''),
  kedudukan: z.string().trim().max(160).optional().default(''),
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  work_unit: z.string().trim().max(100).optional().default(''),
  unit_dpc_name: z.string().trim().max(120).optional().default(''),
});

const importMembersSchema = z.object({
  rows: z.array(importMemberRowSchema).min(1, 'Tidak ada baris anggota untuk diimpor.').max(1500),
  autoCreateUnits: z.boolean().default(true),
  defaultUnitId: z.coerce.number().int().positive().default(1),
});

adminRoutes.post('/members/import', requirePermission('members:create'), async (req, res) => {
  const parsed = importMembersSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data impor tidak valid.' });
    return;
  }

  const isGlobal = hasGlobalDpdScope(req.accessCtx!);
  const { rows, autoCreateUnits, defaultUnitId } = parsed.data;

  try {
    const result = await withTransaction(async (tx) => {
      const unitRows = await tx.queryAll<{ id: number; code: string; name: string; unit_type: string }>(
        `SELECT id, code, name, unit_type FROM organizational_units`
      );

      const unitByKey = new Map<string, number>();
      const usedCodes = new Set<string>();
      for (const u of unitRows) {
        unitByKey.set(u.name.trim().toLowerCase().replace(/\s+/g, ' '), Number(u.id));
        unitByKey.set(u.code.trim().toLowerCase().replace(/\s+/g, ' '), Number(u.id));
        usedCodes.add(u.code.toUpperCase());
      }

      const existingNipps = new Set<string>();
      const memberNippRows = await tx.queryAll<{
        internal_code: string;
        official_number_placeholder: string | null;
      }>(`SELECT internal_code, official_number_placeholder FROM members`);
      for (const m of memberNippRows) {
        existingNipps.add(m.internal_code.trim().toUpperCase());
        if (m.official_number_placeholder && m.official_number_placeholder.trim()) {
          existingNipps.add(m.official_number_placeholder.trim().toUpperCase());
        }
      }

      const createdUnits: string[] = [];
      const skipped: Array<{ full_name: string; nipp: string; reason: string }> = [];
      let insertedCount = 0;

      for (const row of rows) {
        const normalizedNipp = normalizeMemberNumber(row.nipp);
        if (normalizedNipp && existingNipps.has(normalizedNipp.toUpperCase())) {
          skipped.push({
            full_name: row.full_name,
            nipp: normalizedNipp,
            reason: 'NIPP sudah terdaftar / duplikat',
          });
          continue;
        }

        let resolvedUnitId = defaultUnitId;
        const rawUnitName = row.unit_dpc_name.trim().replace(/\s+/g, ' ');
        if (rawUnitName) {
          const lookupKey = rawUnitName.toLowerCase();
          const foundId = unitByKey.get(lookupKey);
          if (foundId !== undefined) {
            resolvedUnitId = foundId;
          } else if (autoCreateUnits && isGlobal) {
            let code = buildUnitCodeFromName(rawUnitName);
            let suffix = 2;
            while (usedCodes.has(code)) {
              code = `${buildUnitCodeFromName(rawUnitName).slice(0, 24)}-${suffix++}`;
            }
            resolvedUnitId = await tx.insertReturningId(
              `INSERT INTO organizational_units
               (code, name, unit_type, parent_unit_id, status, is_public_visible, is_dummy)
               VALUES (?, ?, 'DPC', 1, 'aktif', 1, 0)`,
              [code, rawUnitName]
            );
            usedCodes.add(code);
            unitByKey.set(lookupKey, resolvedUnitId);
            unitByKey.set(code.toLowerCase(), resolvedUnitId);
            createdUnits.push(rawUnitName);
          }
        }

        if (!canAccessUnit(req.accessCtx!, resolvedUnitId)) {
          skipped.push({
            full_name: row.full_name,
            nipp: normalizedNipp || '-',
            reason: 'Unit di luar cakupan akses Anda',
          });
          continue;
        }

        const internalCode = generateRandomCode('MBR');
        await tx.exec(
          `INSERT INTO members
           (internal_code, official_number_placeholder, full_name, unit_id, membership_status,
            job_position, kedudukan, birth_date, work_unit, is_public_profile, is_dummy, created_by, updated_by)
           VALUES (?, ?, ?, ?, 'aktif', ?, ?, ?, ?, 0, 0, ?, ?)`,
          [
            internalCode,
            normalizedNipp,
            row.full_name,
            resolvedUnitId,
            row.job_position || null,
            row.kedudukan || null,
            row.birth_date || null,
            row.work_unit || null,
            req.authUser!.id,
            req.authUser!.id,
          ]
        );

        if (normalizedNipp) {
          existingNipps.add(normalizedNipp.toUpperCase());
        }
        insertedCount++;
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'IMPOR_ANGGOTA_EXCEL',
        entityType: 'members',
        outcome: 'berhasil',
        summary: `Impor Excel/CSV selesai: ${insertedCount} anggota ditambahkan, ${skipped.length} dilewati${createdUnits.length > 0 ? `, unit baru dibuat: ${createdUnits.join(', ')}` : ''}.`,
      });

      return {
        insertedCount,
        skippedCount: skipped.length,
        createdUnits,
        skipped: skipped.slice(0, 50),
      };
    });

    res.status(201).json(result);
  } catch (err) {
    console.error('[POST /members/import]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mengimpor data anggota.' });
  }
});

adminRoutes.delete('/members/:id', requirePermission('members:archive', 'members:update'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{
      id: number;
      full_name: string;
      internal_code: string;
      unit_id: number;
    }>(`SELECT * FROM members WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json({ error: 'Profil anggota tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Akses lintas unit ditolak.' });
      return;
    }

    await pgDb.exec(`DELETE FROM members WHERE id = ?`, [id]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_ANGGOTA',
      entityType: 'members',
      entityId: id,
      unitId: Number(existing.unit_id),
      outcome: 'berhasil',
      summary: `Profil anggota "${existing.full_name}" (${existing.internal_code}) dihapus.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /members/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus profil anggota.' });
  }
});

const memberAvatarSchema = z.object({
  avatarDataUrl: z.string().nullable(),
});

adminRoutes.put('/members/:id/avatar', requirePermission('members:update'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = memberAvatarSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data foto tidak valid.' });
    return;
  }

  const raw = parsed.data.avatarDataUrl;
  if (raw !== null) {
    if (!isValidPortalImageDataUrl(raw)) {
      res.status(400).json({ error: 'Foto harus berformat JPG, PNG, atau WEBP yang valid.' });
      return;
    }
    const bytes = estimateDataUrlBytes(raw);
    if (bytes <= 0 || bytes > MAX_PORTAL_IMAGE_BYTES) {
      res.status(400).json({ error: 'Ukuran foto maksimal 1 MB.' });
      return;
    }
  }

  try {
    const existing = await pgDb.queryOne<{ id: number; full_name: string; unit_id: number }>(
      `SELECT id, full_name, unit_id FROM members WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Profil anggota tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Akses lintas unit ditolak.' });
      return;
    }

    const ts = nowSqlTimestamp();
    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE members SET avatar_data_url = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
        [raw, ts, req.authUser!.id, id]
      );
      await tx.exec(
        `UPDATE users SET avatar_data_url = ?, updated_at = ? WHERE member_id = ?`,
        [raw, ts, id]
      );
      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: raw ? 'UBAH_FOTO_ANGGOTA' : 'HAPUS_FOTO_ANGGOTA',
        entityType: 'members',
        entityId: id,
        unitId: Number(existing.unit_id),
        outcome: 'berhasil',
        summary: raw
          ? `Foto profil "${existing.full_name}" diperbarui melalui Manajemen Data (tersinkron ke Profil Saya & Struktur Organisasi).`
          : `Foto profil "${existing.full_name}" dihapus melalui Manajemen Data.`,
      });
    });

    res.json({ ok: true, avatarDataUrl: raw });
  } catch (err) {
    console.error('[PUT /members/:id/avatar]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan foto profil anggota.' });
  }
});

// --- ACCOUNTS & RBAC ---
adminRoutes.get('/accounts', requirePermission('accounts:manage', 'rbac:manage'), async (_req, res) => {
  try {
    const users = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT u.id, u.username, u.email, u.status, u.member_id, u.primary_unit_id, u.must_change_password, u.created_at,
              m.full_name AS member_name,
              COALESCE(NULLIF(TRIM(m.official_number_placeholder), ''), m.internal_code) AS member_code,
              ou.name AS primary_unit_name
       FROM users u
       LEFT JOIN members m ON m.id = u.member_id
       LEFT JOIN organizational_units ou ON ou.id = u.primary_unit_id
       ORDER BY u.id DESC`
    );

    const assignments = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT ur.id, ur.user_id, ur.role_id, ur.unit_id, ur.period_id,
              r.code AS role_code, r.name AS role_name,
              ou.name AS unit_name
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN organizational_units ou ON ou.id = ur.unit_id`
    );

    const enriched = users.map((u) => ({
      ...u,
      roles: assignments
        .filter((a) => Number(a.user_id) === Number(u.id))
        .map((a) => ({
          ...a,
          role_name: cleanPlaceholderLabel(String(a.role_name)),
        })),
    }));

    res.json({ accounts: enriched });
  } catch (err) {
    console.error('[GET /accounts]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar akun.' });
  }
});

const createAccountSchema = z.object({
  username: z.string().trim().min(3).max(40),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(8).max(128),
  member_id: z.number().int().positive().nullable().optional(),
  primary_unit_id: z.number().int().positive().nullable().optional(),
  role_code: z.string().trim().min(2),
  role_unit_id: z.number().int().positive().nullable().optional(),
});

adminRoutes.post('/accounts', requirePermission('accounts:manage'), async (req, res) => {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data akun tidak valid.' });
    return;
  }
  const d = parsed.data;
  try {
    const role = await pgDb.queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM roles WHERE code = ?`,
      [d.role_code]
    );
    if (!role) {
      res.status(400).json({ error: 'Peran yang dipilih tidak tersedia.' });
      return;
    }

    const newUserId = await withTransaction(async (tx) => {
      const passwordHash = hashPassword(d.password);
      const userId = await tx.insertReturningId(
        `INSERT INTO users (username, email, password_hash, member_id, primary_unit_id, status, must_change_password)
         VALUES (?, ?, ?, ?, ?, 'aktif', 0)`,
        [
          d.username.toLowerCase(),
          d.email ? d.email.toLowerCase() : null,
          passwordHash,
          d.member_id ?? null,
          d.primary_unit_id ?? d.role_unit_id ?? 1,
        ]
      );
      await tx.exec(
        `INSERT INTO user_roles (user_id, role_id, unit_id, period_id, granted_by) VALUES (?, ?, ?, 1, ?)`,
        [userId, Number(role.id), d.role_unit_id ?? d.primary_unit_id ?? null, req.authUser!.id]
      );

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'BUAT_AKUN',
        entityType: 'users',
        entityId: userId,
        unitId: d.role_unit_id ?? d.primary_unit_id ?? 1,
        outcome: 'berhasil',
        summary: `Akun ${d.username.toLowerCase()} dibuat dengan peran ${role.name}.`,
      });
      return userId;
    });

    res.status(201).json({ id: newUserId });
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: 'Nama pengguna, email, atau relasi anggota sudah terpakai.' });
      return;
    }
    console.error('[POST /accounts]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal membuat akun pengguna.' });
  }
});

const updateAccountSchema = z.object({
  username: z.string().trim().min(3).max(40).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(8).max(128).optional().or(z.literal('')),
  member_id: z.number().int().positive().nullable().optional(),
  primary_unit_id: z.number().int().positive().nullable().optional(),
  status: z.enum(['diundang', 'aktif', 'nonaktif']).optional(),
});

adminRoutes.put('/accounts/:id', requirePermission('accounts:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data pembaruan akun tidak valid.' });
    return;
  }
  try {
    const existing = await pgDb.queryOne<{
      id: number;
      username: string;
      email: string | null;
      password_hash: string;
      member_id: number | null;
      primary_unit_id: number | null;
      status: 'diundang' | 'aktif' | 'nonaktif';
    }>(`SELECT * FROM users WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
      return;
    }

    const d = parsed.data;
    if (id === req.authUser!.id && d.status && d.status !== 'aktif') {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun yang sedang dipakai sendiri.' });
      return;
    }

    const nextUsername = d.username ? d.username.toLowerCase() : existing.username;
    const nextEmail = d.email !== undefined ? (d.email ? d.email.toLowerCase() : null) : existing.email;
    const nextMemberId = d.member_id !== undefined ? d.member_id : existing.member_id;
    const nextUnitId = d.primary_unit_id !== undefined ? d.primary_unit_id : existing.primary_unit_id;
    const nextStatus = d.status ?? existing.status;
    const nextPasswordHash = d.password && d.password.length >= 8 ? hashPassword(d.password) : existing.password_hash;
    const ts = nowSqlTimestamp();

    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE users
         SET username = ?, email = ?, password_hash = ?, member_id = ?, primary_unit_id = ?, status = ?, updated_at = ?
         WHERE id = ?`,
        [nextUsername, nextEmail, nextPasswordHash, nextMemberId, nextUnitId, nextStatus, ts, id]
      );

      if (nextStatus !== 'aktif') {
        await tx.exec(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, [ts, id]);
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_AKUN',
        entityType: 'users',
        entityId: id,
        unitId: nextUnitId != null ? Number(nextUnitId) : 1,
        outcome: 'berhasil',
        summary: `Akun ${nextUsername} (#${id}) diperbarui${d.password ? ' (termasuk kata sandi)' : ''}.`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: 'Nama pengguna, email, atau tautan anggota sudah dipakai akun lain.' });
      return;
    }
    console.error('[PUT /accounts/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui akun pengguna.' });
  }
});

adminRoutes.delete('/accounts/:id', requirePermission('accounts:manage'), async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.authUser!.id) {
    res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan untuk login.' });
    return;
  }

  try {
    const existing = await pgDb.queryOne<{ id: number; username: string; primary_unit_id: number | null }>(
      `SELECT id, username, primary_unit_id FROM users WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
      return;
    }

    const hasSuperadmin = await pgDb.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ? AND r.code = 'superadmin'`,
      [id]
    );

    if (Number(hasSuperadmin?.cnt ?? 0) > 0) {
      const otherActiveAdmins = await pgDb.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(DISTINCT u.id) AS cnt
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE u.id != ? AND u.status = 'aktif' AND r.code = 'superadmin'`,
        [id]
      );
      if (Number(otherActiveAdmins?.cnt ?? 0) === 0) {
        res.status(400).json({ error: 'Tidak dapat menghapus satu-satunya akun superadmin yang aktif.' });
        return;
      }
    }

    await withTransaction(async (tx) => {
      await tx.exec(`DELETE FROM sessions WHERE user_id = ?`, [id]);
      await tx.exec(`DELETE FROM users WHERE id = ?`, [id]);
      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'HAPUS_AKUN',
        entityType: 'users',
        entityId: id,
        unitId: existing.primary_unit_id != null ? Number(existing.primary_unit_id) : 1,
        outcome: 'berhasil',
        summary: `Akun pengguna "${existing.username}" (#${id}) dihapus permanen.`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /accounts/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus akun pengguna.' });
  }
});

adminRoutes.patch('/accounts/:id/status', requirePermission('accounts:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ status: z.enum(['diundang', 'aktif', 'nonaktif']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status akun tidak valid.' });
    return;
  }
  if (id === req.authUser!.id && parsed.data.status !== 'aktif') {
    res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun yang sedang dipakai sendiri.' });
    return;
  }
  try {
    const ts = nowSqlTimestamp();
    await withTransaction(async (tx) => {
      await tx.exec(`UPDATE users SET status = ?, updated_at = ? WHERE id = ?`, [parsed.data.status, ts, id]);
      if (parsed.data.status !== 'aktif') {
        await tx.exec(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, [ts, id]);
      }
      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_STATUS_AKUN',
        entityType: 'users',
        entityId: id,
        outcome: 'berhasil',
        summary: `Status akun #${id} diubah menjadi ${parsed.data.status}.`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /accounts/:id/status]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mengubah status akun.' });
  }
});

adminRoutes.post('/accounts/:id/reset-token', requirePermission('accounts:manage'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const userRow = await pgDb.queryOne<{ id: number; username: string }>(
      `SELECT id, username FROM users WHERE id = ?`,
      [id]
    );
    if (!userRow) {
      res.status(404).json({ error: 'Akun tidak ditemukan.' });
      return;
    }
    const rawResetToken = generateRandomToken(12);
    const tokenHash = sha256Hex(rawResetToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await pgDb.exec(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_by) VALUES (?, ?, ?, ?)`,
      [id, tokenHash, expiresAt, req.authUser!.id]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'TERBITKAN_TOKEN_RESET',
      entityType: 'users',
      entityId: id,
      outcome: 'berhasil',
      summary: `Token reset akses satu kali diterbitkan untuk akun ${userRow.username}.`,
    });

    res.status(201).json({
      username: userRow.username,
      resetToken: rawResetToken,
      expiresAt,
    });
  } catch (err) {
    console.error('[POST /accounts/:id/reset-token]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menerbitkan token pemulihan.' });
  }
});

adminRoutes.post('/accounts/:id/roles', requirePermission('rbac:manage'), async (req, res) => {
  const userId = Number(req.params.id);
  const parsed = z
    .object({
      role_code: z.string().trim().min(2),
      unit_id: z.number().int().positive().nullable().optional(),
      period_id: z.number().int().positive().nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Input penetapan peran tidak valid.' });
    return;
  }
  try {
    const role = await pgDb.queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM roles WHERE code = ?`,
      [parsed.data.role_code]
    );
    if (!role) {
      res.status(404).json({ error: 'Peran tidak ditemukan.' });
      return;
    }
    try {
      await pgDb.exec(
        `INSERT INTO user_roles (user_id, role_id, unit_id, period_id, granted_by) VALUES (?, ?, ?, ?, ?)`,
        [userId, Number(role.id), parsed.data.unit_id ?? null, parsed.data.period_id ?? 1, req.authUser!.id]
      );
      await writeAuditLog(pgDb, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'BERI_PERAN',
        entityType: 'user_roles',
        entityId: userId,
        unitId: parsed.data.unit_id ?? null,
        outcome: 'berhasil',
        summary: `Peran "${role.name}" diberikan kepada pengguna #${userId}.`,
      });
      await createInternalNotification(pgDb, {
        userId,
        category: 'akses',
        title: 'Pembaruan Peran Akun',
        body: `Peran ${role.name} telah ditambahkan pada akun Anda.`,
        linkTab: 'overview',
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: 'Pengguna sudah memiliki peran pada cakupan unit tersebut.' });
        return;
      }
      throw err;
    }
  } catch (err) {
    console.error('[POST /accounts/:id/roles]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menambahkan peran pengguna.' });
  }
});

adminRoutes.put('/accounts/:userId/roles/:assignmentId', requirePermission('rbac:manage'), async (req, res) => {
  const userId = Number(req.params.userId);
  const assignmentId = Number(req.params.assignmentId);
  const parsed = z
    .object({
      role_code: z.string().trim().min(2),
      unit_id: z.number().int().positive().nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Input perubahan penugasan peran tidak valid.' });
    return;
  }
  try {
    const target = await pgDb.queryOne<{ id: number; role_code: string; role_name: string }>(
      `SELECT ur.id, r.code AS role_code, r.name AS role_name
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.id = ? AND ur.user_id = ?`,
      [assignmentId, userId]
    );
    if (!target) {
      res.status(404).json({ error: 'Penugasan peran tidak ditemukan.' });
      return;
    }
    if (userId === req.authUser!.id && target.role_code === 'superadmin' && parsed.data.role_code !== 'superadmin') {
      res.status(400).json({ error: 'Tidak dapat menurunkan peran superadmin dari akun Anda sendiri.' });
      return;
    }
    const nextRole = await pgDb.queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM roles WHERE code = ?`,
      [parsed.data.role_code]
    );
    if (!nextRole) {
      res.status(404).json({ error: 'Peran tujuan tidak ditemukan.' });
      return;
    }
    try {
      await pgDb.exec(`UPDATE user_roles SET role_id = ?, unit_id = ? WHERE id = ? AND user_id = ?`, [
        Number(nextRole.id),
        parsed.data.unit_id ?? null,
        assignmentId,
        userId,
      ]);
      await writeAuditLog(pgDb, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_PENUGASAN_PERAN',
        entityType: 'user_roles',
        entityId: userId,
        unitId: parsed.data.unit_id ?? null,
        outcome: 'berhasil',
        summary: `Penugasan peran #${assignmentId} pengguna #${userId} diubah ke "${cleanPlaceholderLabel(nextRole.name)}".`,
      });
      res.json({ ok: true });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: 'Pengguna sudah memiliki kombinasi peran dan unit tersebut.' });
        return;
      }
      throw err;
    }
  } catch (err) {
    console.error('[PUT /accounts/:userId/roles/:assignmentId]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui peran pengguna.' });
  }
});

adminRoutes.delete('/accounts/:userId/roles/:assignmentId', requirePermission('rbac:manage'), async (req, res) => {
  const userId = Number(req.params.userId);
  const assignmentId = Number(req.params.assignmentId);
  try {
    const target = await pgDb.queryOne<{ id: number; role_code: string; role_name: string }>(
      `SELECT ur.id, r.code AS role_code, r.name AS role_name
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.id = ? AND ur.user_id = ?`,
      [assignmentId, userId]
    );

    if (!target) {
      res.status(404).json({ error: 'Penugasan peran tidak ditemukan.' });
      return;
    }
    if (userId === req.authUser!.id && target.role_code === 'superadmin') {
      res.status(400).json({ error: 'Tidak dapat mencabut peran superadmin dari akun Anda sendiri.' });
      return;
    }
    await pgDb.exec(`DELETE FROM user_roles WHERE id = ?`, [assignmentId]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'CABUT_PERAN',
      entityType: 'user_roles',
      entityId: userId,
      outcome: 'berhasil',
      summary: `Peran "${cleanPlaceholderLabel(target.role_name)}" dicabut dari pengguna #${userId}.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /accounts/:userId/roles/:assignmentId]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mencabut peran pengguna.' });
  }
});

adminRoutes.get('/rbac/roles', requirePermission('rbac:manage', 'accounts:manage'), async (_req, res) => {
  try {
    const roles = await pgDb.queryAll<Record<string, unknown>>(`SELECT * FROM roles ORDER BY id ASC`);
    const permissions = await pgDb.queryAll(`SELECT * FROM permissions ORDER BY module ASC, code ASC`);
    const rp = await pgDb.queryAll<{ role_id: number; code: string }>(
      `SELECT rp.role_id, p.code
       FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id`
    );

    res.json({
      roles: roles.map((r) => ({
        ...r,
        name: cleanPlaceholderLabel(String(r.name)),
        permissions: rp.filter((x) => Number(x.role_id) === Number(r.id)).map((x) => x.code),
      })),
      allPermissions: permissions,
    });
  } catch (err) {
    console.error('[GET /rbac/roles]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar peran.' });
  }
});

adminRoutes.put('/rbac/roles/:roleId/permissions', requirePermission('rbac:manage'), async (req, res) => {
  const roleId = Number(req.params.roleId);
  const parsed = z.object({ permissionCodes: z.array(z.string()).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Daftar izin tidak valid.' });
    return;
  }
  try {
    const role = await pgDb.queryOne<{ id: number; code: string; name: string }>(
      `SELECT id, code, name FROM roles WHERE id = ?`,
      [roleId]
    );
    if (!role) {
      res.status(404).json({ error: 'Peran tidak ditemukan.' });
      return;
    }
    if (role.code === 'superadmin' && !parsed.data.permissionCodes.includes('rbac:manage')) {
      res.status(400).json({ error: 'Peran superadmin harus mempertahankan izin rbac:manage.' });
      return;
    }

    await withTransaction(async (tx) => {
      await tx.exec(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
      for (const code of parsed.data.permissionCodes) {
        const p = await tx.queryOne<{ id: number }>(`SELECT id FROM permissions WHERE code = ?`, [code]);
        if (p) {
          await tx.exec(
            `INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT DO NOTHING`,
            [roleId, Number(p.id)]
          );
        }
      }
      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_IZIN_PERAN',
        entityType: 'roles',
        entityId: roleId,
        outcome: 'berhasil',
        summary: `Izin untuk peran "${role.name}" diperbarui (${parsed.data.permissionCodes.length} izin).`,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /rbac/roles/:roleId/permissions]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui izin peran.' });
  }
});

// --- SYSTEM CONFIGS & AUDIT LOGS ---
adminRoutes.get('/configs', requirePermission('config:manage', 'dashboard:view'), async (_req, res) => {
  try {
    const rows = await pgDb.queryAll<{
      key: string;
      value_json: string;
      description: string;
      updated_at: string;
    }>(`SELECT key, value_json, description, updated_at FROM system_configs`);
    res.json({
      configs: rows.map((r) => ({
        key: r.key,
        value: JSON.parse(r.value_json),
        description: r.description,
        updatedAt: r.updated_at,
      })),
    });
  } catch (err) {
    console.error('[GET /configs]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat konfigurasi sistem.' });
  }
});

adminRoutes.put('/configs/:key', requirePermission('config:manage'), async (req, res) => {
  const key = req.params.key;
  if (!['organization_profile', 'letter_number_pattern', 'privacy_retention_policy', 'finance_opening_balances'].includes(key)) {
    res.status(400).json({ error: 'Kunci konfigurasi tidak dapat diubah dari endpoint ini.' });
    return;
  }
  try {
    await pgDb.exec(
      `UPDATE system_configs SET value_json = ?, updated_by = ?, updated_at = ? WHERE key = ?`,
      [JSON.stringify(req.body.value ?? {}), req.authUser!.id, nowSqlTimestamp(), key]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_KONFIGURASI',
      entityType: 'system_configs',
      entityId: key,
      outcome: 'berhasil',
      summary: `Konfigurasi sistem "${key}" diperbarui.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /configs/:key]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui konfigurasi sistem.' });
  }
});

adminRoutes.get('/audit-logs', requirePermission('audit:view'), async (req, res) => {
  try {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 80));
    const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
    const where = action ? `WHERE action ILIKE ?` : '';
    const params = action ? [`%${action}%`, limit] : [limit];

    const logs = await pgDb.queryAll(
      `SELECT * FROM audit_logs ${where} ORDER BY id DESC LIMIT ?`,
      params
    );
    res.json({ logs });
  } catch (err) {
    console.error('[GET /audit-logs]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat log audit.' });
  }
});

// =========================================================
// SUPERADMIN-ONLY PORTAL VISUAL EDITORS (HERO, DPC, GALLERY)
// =========================================================
function isSuperadminRequest(req: import('express').Request): boolean {
  return Boolean(req.accessCtx?.roles?.some((r) => r.roleCode === 'superadmin'));
}

async function readPortalVisualConfig(): Promise<PortalVisualConfig> {
  const row = await pgDb.queryOne<{ value_json: string }>(
    `SELECT value_json FROM system_configs WHERE key = ?`,
    ['portal_visual_config']
  );
  if (!row?.value_json) {
    return { hero: {}, dpcOverrides: {}, gallery: [] };
  }
  try {
    const parsed = JSON.parse(row.value_json) as PortalVisualConfig;
    return {
      hero: parsed.hero || {},
      dpcOverrides: parsed.dpcOverrides || {},
      gallery: Array.isArray(parsed.gallery) ? parsed.gallery : [],
    };
  } catch {
    return { hero: {}, dpcOverrides: {}, gallery: [] };
  }
}

async function savePortalVisualConfig(config: PortalVisualConfig, userId: number): Promise<void> {
  const now = nowSqlTimestamp();
  const payload = JSON.stringify({
    hero: config.hero || {},
    dpcOverrides: config.dpcOverrides || {},
    gallery: (config.gallery || []).slice(0, MAX_GALLERY_VISIBLE),
  });
  await pgDb.exec(
    `INSERT INTO system_configs (key, value_json, description, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
    ['portal_visual_config', payload, 'Konfigurasi visual Hero Beranda, kartu DPC, dan galeri dokumentasi publik.', userId, now]
  );
}

function validateUploadedImage(dataUrl: string | undefined, label: string): string | null {
  if (!dataUrl) return null;
  if (!isValidPortalImageDataUrl(dataUrl)) {
    return `${label} harus berupa gambar JPG, PNG, atau WEBP yang valid.`;
  }
  const bytes = estimateDataUrlBytes(dataUrl);
  if (bytes <= 0 || bytes > MAX_PORTAL_IMAGE_BYTES) {
    return `Ukuran ${label} maksimal 1 MB.`;
  }
  return null;
}

const heroVisualSchema = z.object({
  kicker: z.string().trim().max(140).optional(),
  headline: z.string().trim().min(5, 'Headline minimal 5 karakter.').max(200).optional(),
  subheadline: z.string().trim().max(400).optional(),
  sideTitle: z.string().trim().max(100).optional(),
  sideCaption: z.string().trim().max(260).optional(),
  bgImageDataUrl: z.string().optional(),
  sideImageDataUrl: z.string().optional(),
});

adminRoutes.put('/portal-visual/hero', async (req, res) => {
  if (!isSuperadminRequest(req)) {
    res.status(403).json({ error: 'Hanya akun Superadmin yang dapat mengedit tampilan Beranda.' });
    return;
  }
  const parsed = heroVisualSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data hero tidak valid.' });
    return;
  }

  const d = parsed.data;
  const bgErr = validateUploadedImage(d.bgImageDataUrl, 'Foto Latar Hero');
  if (bgErr) {
    res.status(400).json({ error: bgErr });
    return;
  }
  const sideErr = validateUploadedImage(d.sideImageDataUrl, 'Foto Kartu Samping Hero');
  if (sideErr) {
    res.status(400).json({ error: sideErr });
    return;
  }

  try {
    const current = await readPortalVisualConfig();
    const now = nowSqlTimestamp();
    const nextHero = {
      ...current.hero,
      ...(d.kicker !== undefined ? { kicker: d.kicker } : {}),
      ...(d.headline !== undefined ? { headline: d.headline } : {}),
      ...(d.subheadline !== undefined ? { subheadline: d.subheadline } : {}),
      ...(d.sideTitle !== undefined ? { sideTitle: d.sideTitle } : {}),
      ...(d.sideCaption !== undefined ? { sideCaption: d.sideCaption } : {}),
      ...(d.bgImageDataUrl ? { bgImageUrl: d.bgImageDataUrl } : {}),
      ...(d.sideImageDataUrl ? { sideImageUrl: d.sideImageDataUrl } : {}),
    };

    const nextGallery: PortalGalleryEntry[] = [...(current.gallery || [])];
    if (d.sideImageDataUrl) {
      nextGallery.unshift({
        id: `hero-side-${Date.now()}`,
        src: d.sideImageDataUrl,
        title: d.sideTitle || current.hero?.sideTitle || 'Dokumentasi Beranda SPKA DPD 9 Jember',
        caption: d.sideCaption || current.hero?.sideCaption || 'Pembaruan foto kartu utama beranda.',
        category: 'Beranda',
        uploadedAt: now,
        source: 'hero_side',
      });
    }
    if (d.bgImageDataUrl) {
      nextGallery.unshift({
        id: `hero-bg-${Date.now()}`,
        src: d.bgImageDataUrl,
        title: 'Latar Utama Beranda',
        caption: d.headline || current.hero?.headline || 'Pembaruan foto latar utama beranda.',
        category: 'Beranda',
        uploadedAt: now,
        source: 'hero_bg',
      });
    }

    const updated: PortalVisualConfig = {
      hero: nextHero,
      dpcOverrides: current.dpcOverrides || {},
      gallery: nextGallery.slice(0, MAX_GALLERY_VISIBLE),
    };

    await savePortalVisualConfig(updated, req.authUser!.id);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'EDIT_HERO_BERANDA',
      entityType: 'system_configs',
      entityId: 'portal_visual_config',
      outcome: 'berhasil',
      summary: 'Tampilan Hero Beranda portal publik diperbarui oleh Superadmin.',
    });

    res.json({ portalVisual: updated });
  } catch (err) {
    console.error('[PUT /portal-visual/hero]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan pembaruan Hero Beranda.' });
  }
});

const dpcVisualSchema = z.object({
  name: z.string().trim().min(2, 'Nama DPC minimal 2 karakter.').max(100).optional(),
  regionLabel: z.string().trim().max(120).optional(),
  imageDataUrl: z.string().optional(),
});

adminRoutes.put('/portal-visual/dpc/:key', async (req, res) => {
  if (!isSuperadminRequest(req)) {
    res.status(403).json({ error: 'Hanya akun Superadmin yang dapat mengedit kartu DPC.' });
    return;
  }
  const key = decodeURIComponent(req.params.key || '').trim().toLowerCase();
  if (!key || key.length > 60) {
    res.status(400).json({ error: 'Kunci DPC tidak valid.' });
    return;
  }
  const parsed = dpcVisualSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data kartu DPC tidak valid.' });
    return;
  }

  const d = parsed.data;
  const imgErr = validateUploadedImage(d.imageDataUrl, 'Foto Kartu DPC');
  if (imgErr) {
    res.status(400).json({ error: imgErr });
    return;
  }

  try {
    const current = await readPortalVisualConfig();
    const now = nowSqlTimestamp();
    const prevOverride = current.dpcOverrides?.[key] || { key };
    const nextOverride = {
      ...prevOverride,
      key,
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.regionLabel !== undefined ? { regionLabel: d.regionLabel } : {}),
      ...(d.imageDataUrl ? { imageUrl: d.imageDataUrl } : {}),
      updatedAt: now,
    };

    const nextGallery: PortalGalleryEntry[] = [...(current.gallery || [])];
    if (d.imageDataUrl) {
      nextGallery.unshift({
        id: `dpc-${key.replace(/[^a-z0-9]/g, '-')}-${Date.now()}`,
        src: d.imageDataUrl,
        title: nextOverride.name || key.toUpperCase(),
        caption: nextOverride.regionLabel || 'Dokumentasi wilayah kerja DPC.',
        category: nextOverride.name || 'DPC',
        location: nextOverride.regionLabel || undefined,
        uploadedAt: now,
        source: 'dpc',
      });
    }

    const updated: PortalVisualConfig = {
      hero: current.hero || {},
      dpcOverrides: {
        ...(current.dpcOverrides || {}),
        [key]: nextOverride,
      },
      gallery: nextGallery.slice(0, MAX_GALLERY_VISIBLE),
    };

    await savePortalVisualConfig(updated, req.authUser!.id);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'EDIT_KARTU_DPC',
      entityType: 'system_configs',
      entityId: `dpc:${key}`,
      outcome: 'berhasil',
      summary: `Kartu DPC "${nextOverride.name || key}" diperbarui oleh Superadmin.`,
    });

    res.json({ portalVisual: updated });
  } catch (err) {
    console.error('[PUT /portal-visual/dpc/:key]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan pembaruan kartu DPC.' });
  }
});

adminRoutes.delete('/portal-visual/gallery/:id', async (req, res) => {
  if (!isSuperadminRequest(req)) {
    res.status(403).json({ error: 'Hanya akun Superadmin yang dapat menghapus foto galeri.' });
    return;
  }
  const id = req.params.id;
  try {
    const current = await readPortalVisualConfig();
    const updated: PortalVisualConfig = {
      hero: current.hero || {},
      dpcOverrides: current.dpcOverrides || {},
      gallery: (current.gallery || []).filter((item) => item.id !== id),
    };
    await savePortalVisualConfig(updated, req.authUser!.id);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_FOTO_GALERI',
      entityType: 'system_configs',
      entityId: id,
      outcome: 'berhasil',
      summary: `Foto galeri "${id}" dihapus oleh Superadmin.`,
    });
    res.json({ portalVisual: updated });
  } catch (err) {
    console.error('[DELETE /portal-visual/gallery/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus foto galeri.' });
  }
});
