import { Router } from 'express';
import { z } from 'zod';
import { nowSqlTimestamp, pgDb, withTransaction, type DbExecutor } from '../pgDb';
import { requireAuth, requirePermission } from '../authMiddleware';
import {
  buildPublicMediaUrl,
  canAccessUnit,
  canUserApproveContent,
  getAssignedUnitIds,
  hasGlobalDpdScope,
  resolveEditedContentStatus,
  resolveInitialContentStatus,
} from '../domainLogic';
import { slugifyTitle } from '../security';
import { createInternalNotification, notifyUsersWithRoleOrPermission, writeAuditLog } from '../audit';
import type { ContentStatus, DpcPolicyAuthority, PublicationMode, UnitType } from '../../shared/types';

export const contentRoutes = Router();
contentRoutes.use(requireAuth);

async function resolveEffectivePolicy(db: DbExecutor, unitId: number) {
  const unit = await db.queryOne<{ id: number; unit_type: UnitType }>(
    `SELECT id, unit_type FROM organizational_units WHERE id = ?`,
    [unitId]
  );

  if (!unit) return null;

  if (unit.unit_type === 'DPD') {
    const p = await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM publication_policies WHERE scope_type = 'DPD'`
    );
    return {
      unitType: unit.unit_type,
      mode: (p?.mode || 'direct') as PublicationMode,
      allowedApproverRoles: JSON.parse(
        (p?.allowed_approver_roles as string) || '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]'
      ) as string[],
      dpcAuthority: (p?.dpc_authority || 'dpd_only') as DpcPolicyAuthority,
    };
  }

  const unitSpecific = await db.queryOne<Record<string, unknown>>(
    `SELECT * FROM publication_policies WHERE scope_type = 'DPC_UNIT' AND unit_id = ?`,
    [unitId]
  );

  const p =
    unitSpecific ||
    (await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM publication_policies WHERE scope_type = 'DPC_DEFAULT'`
    ));

  return {
    unitType: unit.unit_type,
    mode: (p?.mode || 'direct') as PublicationMode,
    allowedApproverRoles: JSON.parse(
      (p?.allowed_approver_roles as string) || '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]'
    ) as string[],
    dpcAuthority: (p?.dpc_authority || 'dpd_only') as DpcPolicyAuthority,
  };
}

contentRoutes.get('/policies', requirePermission('content:view', 'policy:manage'), async (_req, res) => {
  try {
    const rawRows = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT pp.*, ou.name AS unit_name, ou.code AS unit_code
       FROM publication_policies pp
       LEFT JOIN organizational_units ou ON ou.id = pp.unit_id
       ORDER BY pp.id ASC`
    );
    const rows = rawRows.map((r) => ({
      ...r,
      allowed_approver_roles: JSON.parse((r.allowed_approver_roles as string) || '[]'),
    }));
    res.json({ policies: rows });
  } catch (err) {
    console.error('[GET /policies]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat kebijakan publikasi.' });
  }
});

const policyUpdateSchema = z.object({
  scope_type: z.enum(['DPD', 'DPC_DEFAULT', 'DPC_UNIT']),
  unit_id: z.number().int().positive().nullable().optional(),
  mode: z.enum(['direct', 'approval']),
  allowed_approver_roles: z
    .array(z.enum(['ketua_dpd', 'wakil_ketua_dpd', 'sekretaris_dpd']))
    .min(1, 'Pilih sekurangnya satu jabatan pejabat yang berwenang menyetujui.'),
  dpc_authority: z.enum(['dpd_only', 'dpd_or_dpc_designated']).default('dpd_only'),
});

contentRoutes.put('/policies', requirePermission('policy:manage'), async (req, res) => {
  if (!hasGlobalDpdScope(req.accessCtx!)) {
    res.status(403).json({ error: 'Hanya pejabat/pengelola DPD berwenang yang dapat mengubah kebijakan publikasi.' });
    return;
  }
  const parsed = policyUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Konfigurasi kebijakan tidak valid.' });
    return;
  }
  const d = parsed.data;
  const ts = nowSqlTimestamp();

  try {
    if (d.scope_type === 'DPC_UNIT') {
      if (!d.unit_id) {
        res.status(400).json({ error: 'Unit DPC wajib dipilih untuk kebijakan khusus unit.' });
        return;
      }
      const existing = await pgDb.queryOne<{ id: number }>(
        `SELECT id FROM publication_policies WHERE scope_type = 'DPC_UNIT' AND unit_id = ?`,
        [d.unit_id]
      );
      if (existing) {
        await pgDb.exec(
          `UPDATE publication_policies
           SET mode = ?, allowed_approver_roles = ?, dpc_authority = ?, updated_by = ?, updated_at = ?
           WHERE id = ?`,
          [d.mode, JSON.stringify(d.allowed_approver_roles), d.dpc_authority, req.authUser!.id, ts, Number(existing.id)]
        );
      } else {
        await pgDb.exec(
          `INSERT INTO publication_policies (scope_type, unit_id, mode, allowed_approver_roles, dpc_authority, updated_by)
           VALUES ('DPC_UNIT', ?, ?, ?, ?, ?)`,
          [d.unit_id, d.mode, JSON.stringify(d.allowed_approver_roles), d.dpc_authority, req.authUser!.id]
        );
      }
    } else {
      await pgDb.exec(
        `UPDATE publication_policies
         SET mode = ?, allowed_approver_roles = ?, dpc_authority = ?, updated_by = ?, updated_at = ?
         WHERE scope_type = ?`,
        [d.mode, JSON.stringify(d.allowed_approver_roles), d.dpc_authority, req.authUser!.id, ts, d.scope_type]
      );
    }

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UBAH_KEBIJAKAN_PUBLIKASI',
      entityType: 'publication_policies',
      entityId: d.scope_type,
      unitId: d.unit_id ?? 1,
      outcome: 'berhasil',
      summary: `Kebijakan publikasi ${d.scope_type} diatur ke mode "${d.mode}" (berlaku untuk pengajuan konten baru; konten yang sudah terbit tetap tayang).`,
      metadata: {
        mode: d.mode,
        allowedApproverRoles: d.allowed_approver_roles,
        dpcAuthority: d.dpc_authority,
      },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /policies]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui kebijakan publikasi.' });
  }
});

contentRoutes.delete('/policies/:id', requirePermission('policy:manage'), async (req, res) => {
  if (!hasGlobalDpdScope(req.accessCtx!)) {
    res.status(403).json({ error: 'Hanya pejabat/pengelola DPD berwenang yang dapat menghapus kebijakan khusus DPC.' });
    return;
  }
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{
      id: number;
      scope_type: string;
      unit_id: number | null;
      unit_name: string | null;
    }>(
      `SELECT pp.*, ou.name AS unit_name
       FROM publication_policies pp
       LEFT JOIN organizational_units ou ON ou.id = pp.unit_id
       WHERE pp.id = ?`,
      [id]
    );

    if (!existing) {
      res.status(404).json({ error: 'Kebijakan tidak ditemukan.' });
      return;
    }
    if (existing.scope_type !== 'DPC_UNIT') {
      res.status(400).json({ error: 'Kebijakan dasar DPD dan default DPC tidak dapat dihapus, hanya dapat diubah.' });
      return;
    }

    await pgDb.exec(`DELETE FROM publication_policies WHERE id = ?`, [id]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_KEBIJAKAN_PUBLIKASI',
      entityType: 'publication_policies',
      entityId: id,
      unitId: existing.unit_id != null ? Number(existing.unit_id) : 1,
      outcome: 'berhasil',
      summary: `Kebijakan khusus unit ${existing.unit_name || `#${existing.unit_id}`} dihapus dan kembali mengikuti Kebijakan Default DPC.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /policies/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus kebijakan khusus unit.' });
  }
});

contentRoutes.get('/contents', requirePermission('content:view'), async (req, res) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    if (!hasGlobalDpdScope(req.accessCtx!)) {
      const unitIds = getAssignedUnitIds(req.accessCtx!);
      if (unitIds.length === 0) {
        where.push(`c.visibility = 'publik'`);
      } else {
        where.push(`(c.unit_id IN (${unitIds.map(() => '?').join(',')}) OR c.visibility = 'publik')`);
        params.push(...unitIds);
      }
    }

    if (status) {
      where.push(`c.status = ?`);
      params.push(status);
    }
    if (type) {
      where.push(`c.content_type = ?`);
      params.push(type);
    }
    if (q) {
      where.push(`(c.title ILIKE ? OR c.category ILIKE ?)`);
      params.push(`%${q}%`, `%${q}%`);
    }

    const rawItems = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT c.*, ou.name AS unit_name, ou.unit_type, u.username AS author_username,
              a.original_name AS attachment_name, a.mime_type AS attachment_mime
       FROM contents c
       JOIN organizational_units ou ON ou.id = c.unit_id
       LEFT JOIN users u ON u.id = c.author_user_id
       LEFT JOIN attachments a ON a.id = c.attachment_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.updated_at DESC, c.id DESC
       LIMIT 150`,
      params
    );

    const items = rawItems.map((row) => ({
      ...row,
      photo_url:
        row.status === 'terbit' && row.visibility === 'publik'
          ? buildPublicMediaUrl(
              row.attachment_id ? Number(row.attachment_id) : null,
              (row.attachment_mime as string | null) ?? null
            )
          : null,
    }));

    res.json({ contents: items });
  } catch (err) {
    console.error('[GET /contents]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar konten.' });
  }
});

const createContentSchema = z.object({
  content_type: z.enum(['berita', 'publikasi', 'kegiatan']),
  title: z.string().trim().min(4, 'Judul minimal 4 karakter.').max(180),
  summary: z.string().trim().min(10, 'Ringkasan minimal 10 karakter.').max(400),
  body: z.string().trim().min(15, 'Isi konten minimal 15 karakter.').max(20000),
  category: z.string().trim().min(2).max(60),
  unit_id: z.number().int().positive(),
  period_id: z.number().int().positive().nullable().optional(),
  visibility: z.enum(['publik', 'internal']).default('publik'),
  intent: z.enum(['draft', 'publish']).default('publish'),
  scheduled_at: z.string().nullable().optional(),
  event_start_at: z.string().nullable().optional(),
  event_end_at: z.string().nullable().optional(),
  event_location: z.string().trim().max(200).nullable().optional(),
  attachment_id: z.number().int().positive().nullable().optional(),
  is_dummy: z.boolean().default(false),
});

contentRoutes.post('/contents', requirePermission('content:create'), async (req, res) => {
  const parsed = createContentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Isian konten tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak membuat konten untuk unit di luar penugasan Anda.' });
    return;
  }

  try {
    const policy = await resolveEffectivePolicy(pgDb, d.unit_id);
    if (!policy) {
      res.status(404).json({ error: 'Unit organisasi tidak ditemukan.' });
      return;
    }

    const nextStatus =
      d.visibility === 'internal' && d.intent === 'publish'
        ? 'terbit'
        : resolveInitialContentStatus(d.intent, policy.mode, d.scheduled_at);

    const slug = slugifyTitle(d.title);
    const publishedAt = nextStatus === 'terbit' ? new Date().toISOString() : null;

    const contentId = await withTransaction(async (tx) => {
      const id = await tx.insertReturningId(
        `INSERT INTO contents
         (content_type, title, slug, summary, body, category, unit_id, period_id, author_user_id, visibility,
          status, policy_mode_snapshot, event_start_at, event_end_at, event_location, published_at, scheduled_at, attachment_id, is_dummy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.content_type,
          d.title,
          slug,
          d.summary,
          d.body,
          d.category,
          d.unit_id,
          d.period_id ?? 1,
          req.authUser!.id,
          d.visibility,
          nextStatus,
          policy.mode,
          d.event_start_at || null,
          d.event_end_at || null,
          d.event_location || null,
          publishedAt,
          d.scheduled_at || null,
          d.attachment_id ?? null,
          d.is_dummy ? 1 : 0,
        ]
      );

      await tx.exec(
        `INSERT INTO content_revisions (content_id, revision_number, title, summary, body, edited_by)
         VALUES (?, 1, ?, ?, ?, ?)`,
        [id, d.title, d.summary, d.body, req.authUser!.id]
      );

      if (nextStatus === 'menunggu_persetujuan') {
        await tx.exec(
          `INSERT INTO content_approvals (content_id, action, actor_user_id, actor_role_code, decision_note)
           VALUES (?, 'ajukan', ?, ?, 'Diajukan untuk persetujuan pejabat berwenang sesuai kebijakan aktif.')`,
          [id, req.authUser!.id, req.authUser!.roles[0]?.roleCode || null]
        );

        await notifyUsersWithRoleOrPermission(tx, {
          roleCodes: policy.allowedApproverRoles,
          category: 'persetujuan_konten',
          title: 'Pengajuan Persetujuan Publikasi',
          body: `Konten "${d.title}" menunggu persetujuan salah satu pejabat DPD yang ditetapkan.`,
          linkTab: 'content',
          excludeUserId: req.authUser!.id,
        });
      } else if (nextStatus === 'terbit') {
        await tx.exec(
          `INSERT INTO content_approvals (content_id, action, actor_user_id, actor_role_code, decision_note)
           VALUES (?, 'terbitkan', ?, ?, 'Diterbitkan langsung sesuai kebijakan publikasi aktif.')`,
          [id, req.authUser!.id, req.authUser!.roles[0]?.roleCode || null]
        );
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'BUAT_KONTEN',
        entityType: 'contents',
        entityId: id,
        unitId: d.unit_id,
        outcome: 'berhasil',
        summary: `Konten "${d.title}" dibuat dengan status "${nextStatus}" (kebijakan: ${policy.mode}).`,
      });

      return id;
    });

    res.status(201).json({ id: contentId, slug, status: nextStatus, policyMode: policy.mode });
  } catch (err) {
    console.error('[POST /contents]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan konten baru.' });
  }
});

const updateContentSchema = createContentSchema.extend({
  intent: z.enum(['keep', 'draft', 'publish']).default('keep'),
});

contentRoutes.put('/contents/:id', requirePermission('content:update'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM contents WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Tidak berhak menyunting konten unit di luar penugasan Anda.' });
      return;
    }

    const parsed = updateContentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Perubahan konten tidak valid.' });
      return;
    }
    const d = parsed.data;
    if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
      res.status(403).json({ error: 'Tidak berhak memindahkan konten ke unit di luar penugasan Anda.' });
      return;
    }

    const policy = await resolveEffectivePolicy(pgDb, d.unit_id);
    if (!policy) {
      res.status(404).json({ error: 'Unit organisasi tidak ditemukan.' });
      return;
    }

    const nextStatus = resolveEditedContentStatus({
      currentStatus: String(existing.status) as ContentStatus,
      intent: d.intent,
      visibility: d.visibility,
      policyMode: policy.mode,
      scheduledAt: d.scheduled_at,
    });

    const publishedAt =
      nextStatus === 'terbit'
        ? (existing.published_at as string | null) || new Date().toISOString()
        : (existing.published_at as string | null);

    const nextAttachmentId =
      d.attachment_id !== undefined
        ? d.attachment_id
        : existing.attachment_id != null
          ? Number(existing.attachment_id)
          : null;

    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE contents
         SET content_type = ?, title = ?, summary = ?, body = ?, category = ?, unit_id = ?,
             visibility = ?, status = ?, policy_mode_snapshot = ?, event_start_at = ?, event_end_at = ?,
             event_location = ?, published_at = ?, scheduled_at = ?, attachment_id = ?, is_dummy = ?, updated_at = ?
         WHERE id = ?`,
        [
          d.content_type,
          d.title,
          d.summary,
          d.body,
          d.category,
          d.unit_id,
          d.visibility,
          nextStatus,
          d.intent === 'publish' ? policy.mode : String(existing.policy_mode_snapshot),
          d.event_start_at || null,
          d.event_end_at || null,
          d.event_location || null,
          publishedAt,
          d.scheduled_at || null,
          nextAttachmentId,
          d.is_dummy ? 1 : 0,
          nowSqlTimestamp(),
          id,
        ]
      );

      const maxRevRow = await tx.queryOne<{ max_rev: string | number }>(
        `SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM content_revisions WHERE content_id = ?`,
        [id]
      );
      await tx.exec(
        `INSERT INTO content_revisions (content_id, revision_number, title, summary, body, edited_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, Number(maxRevRow?.max_rev ?? 0) + 1, d.title, d.summary, d.body, req.authUser!.id]
      );

      if (d.intent === 'publish' && nextStatus === 'menunggu_persetujuan') {
        await tx.exec(
          `INSERT INTO content_approvals (content_id, action, actor_user_id, actor_role_code, decision_note)
           VALUES (?, 'ajukan', ?, ?, 'Diajukan ulang setelah penyuntingan sesuai kebijakan aktif.')`,
          [id, req.authUser!.id, req.authUser!.roles[0]?.roleCode || null]
        );

        await notifyUsersWithRoleOrPermission(tx, {
          roleCodes: policy.allowedApproverRoles,
          category: 'persetujuan_konten',
          title: 'Pengajuan Persetujuan Publikasi (Suntingan)',
          body: `Konten "${d.title}" diajukan ulang dan menunggu persetujuan pejabat DPD.`,
          linkTab: 'content',
          excludeUserId: req.authUser!.id,
        });
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_KONTEN',
        entityType: 'contents',
        entityId: id,
        unitId: d.unit_id,
        outcome: 'berhasil',
        summary: `Konten "${d.title}" disunting (status: ${nextStatus}).`,
      });
    });

    res.json({ ok: true, id, status: nextStatus, policyMode: policy.mode });
  } catch (err) {
    console.error('[PUT /contents/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui konten.' });
  }
});

contentRoutes.delete('/contents/:id', requirePermission('content:archive', 'content:update'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const existing = await pgDb.queryOne<{ id: number; title: string; unit_id: number }>(
      `SELECT * FROM contents WHERE id = ?`,
      [id]
    );
    if (!existing) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(existing.unit_id))) {
      res.status(403).json({ error: 'Tidak berhak menghapus konten unit di luar penugasan Anda.' });
      return;
    }

    await pgDb.exec(`DELETE FROM contents WHERE id = ?`, [id]);
    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'HAPUS_KONTEN',
      entityType: 'contents',
      entityId: id,
      unitId: Number(existing.unit_id),
      outcome: 'berhasil',
      summary: `Konten "${existing.title}" dihapus.`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /contents/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus konten.' });
  }
});

contentRoutes.get('/contents/:id/history', requirePermission('content:view'), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const revisions = await pgDb.queryAll(
      `SELECT cr.*, u.username AS editor_username
       FROM content_revisions cr LEFT JOIN users u ON u.id = cr.edited_by
       WHERE cr.content_id = ? ORDER BY cr.revision_number DESC`,
      [id]
    );
    const approvals = await pgDb.queryAll(
      `SELECT ca.*, u.username AS actor_username
       FROM content_approvals ca LEFT JOIN users u ON u.id = ca.actor_user_id
       WHERE ca.content_id = ? ORDER BY ca.id DESC`,
      [id]
    );
    res.json({ revisions, approvals });
  } catch (err) {
    console.error('[GET /contents/:id/history]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat riwayat konten.' });
  }
});

const approvalDecisionSchema = z.object({
  decision: z.enum(['setujui', 'tolak', 'tarik']),
  note: z.string().trim().max(400).optional(),
});

contentRoutes.post('/contents/:id/decision', requirePermission('content:approve', 'content:archive'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = approvalDecisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Keputusan publikasi tidak valid.' });
    return;
  }

  try {
    const content = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM contents WHERE id = ?`,
      [id]
    );
    if (!content) {
      res.status(404).json({ error: 'Konten tidak ditemukan.' });
      return;
    }

    const unitId = Number(content.unit_id);
    const policy = await resolveEffectivePolicy(pgDb, unitId);
    if (!policy) {
      res.status(404).json({ error: 'Unit konten tidak ditemukan.' });
      return;
    }

    const decision = parsed.data.decision;
    if (decision === 'tarik') {
      if (!canAccessUnit(req.accessCtx!, unitId) && !hasGlobalDpdScope(req.accessCtx!)) {
        res.status(403).json({ error: 'Tidak berhak mengarsipkan konten ini.' });
        return;
      }
    } else {
      const allowed = canUserApproveContent(
        req.accessCtx!,
        policy.allowedApproverRoles,
        policy.unitType,
        policy.dpcAuthority,
        unitId
      );
      if (!allowed) {
        await writeAuditLog(pgDb, {
          actorUserId: req.authUser!.id,
          actorLabel: req.authUser!.username,
          action: 'PERSETUJUAN_KONTEN_DITOLAK',
          entityType: 'contents',
          entityId: id,
          unitId,
          outcome: 'ditolak',
          summary: `Pengguna ${req.authUser!.username} bukan pejabat yang ditetapkan pada kebijakan persetujuan unit #${unitId}.`,
        });
        res.status(403).json({
          error: `Persetujuan membutuhkan salah satu pejabat yang ditetapkan dalam kebijakan (${policy.allowedApproverRoles.join(', ')}).`,
        });
        return;
      }
    }

    const nextStatus =
      decision === 'setujui'
        ? content.scheduled_at && new Date(String(content.scheduled_at)).getTime() > Date.now()
          ? 'terjadwal'
          : 'terbit'
        : decision === 'tolak'
          ? 'ditolak'
          : 'diarsipkan';

    const approverRole =
      req.authUser!.roles.find((r) => policy.allowedApproverRoles.includes(r.roleCode))?.roleCode ||
      req.authUser!.roles[0]?.roleCode ||
      null;

    const ts = nowSqlTimestamp();
    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE contents
         SET status = ?, published_at = CASE WHEN ? = 'terbit' AND published_at IS NULL THEN ? ELSE published_at END, updated_at = ?
         WHERE id = ?`,
        [nextStatus, nextStatus, ts, ts, id]
      );

      await tx.exec(
        `INSERT INTO content_approvals (content_id, action, actor_user_id, actor_role_code, decision_note)
         VALUES (?, ?, ?, ?, ?)`,
        [id, decision, req.authUser!.id, approverRole, parsed.data.note || null]
      );

      if (content.author_user_id) {
        await createInternalNotification(tx, {
          userId: Number(content.author_user_id),
          category: 'persetujuan_konten',
          title: `Konten ${nextStatus === 'terbit' ? 'Disetujui & Terbit' : nextStatus}`,
          body: `Konten "${String(content.title)}" telah diproses (${decision}).`,
          linkTab: 'content',
        });
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: `KONTEN_${decision.toUpperCase()}`,
        entityType: 'contents',
        entityId: id,
        unitId,
        outcome: 'berhasil',
        summary: `Konten #${id} "${String(content.title)}" diproses (${decision} -> ${nextStatus}).`,
      });
    });

    res.json({ ok: true, status: nextStatus });
  } catch (err) {
    console.error('[POST /contents/:id/decision]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memproses keputusan konten.' });
  }
});
