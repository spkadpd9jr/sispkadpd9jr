import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { getUploadDir, nowSqlTimestamp, pgDb, withTransaction, type DbExecutor } from '../pgDb';
import { requireAuth, requirePermission } from '../authMiddleware';
import {
  canAccessUnit,
  canUserApprovePublicFinance,
  canUserModifyFinanceTransaction,
  computeLedgerSummary,
  formatLetterNumberPattern,
  getAssignedUnitIds,
  hasGlobalDpdScope,
  hasPermission,
  isCorrespondenceRecipientMatch,
  validateCorrespondenceSubmission,
  validateTransactionAmount,
  type CorrespondenceRecipientRow,
} from '../domainLogic';
import {
  getNormalizedUploadMimeType,
  isAllowedUploadFile,
  resolveSafeUploadPath,
  sanitizeOriginalFilename,
} from '../security';
import { getMemberDisplayCode } from '../../shared/memberCode';
import { createInternalNotification, writeAuditLog } from '../audit';

export const operationsRoutes = Router();
operationsRoutes.use(requireAuth);

// ==========================================
// PRIVATE FILE STORAGE & DOWNLOADS
// ==========================================

function canUploadForModule(ctx: NonNullable<Express.Request['accessCtx']>, moduleName: string): boolean {
  switch (moduleName) {
    case 'finance':
      return hasPermission(ctx, 'finance:create') || hasPermission(ctx, 'finance:update');
    case 'correspondence':
      return hasPermission(ctx, 'correspondence:manage');
    case 'content':
      return hasPermission(ctx, 'content:create') || hasPermission(ctx, 'content:update');
    case 'meetings':
      return hasPermission(ctx, 'meetings:manage');
    default:
      return (
        hasPermission(ctx, 'correspondence:manage') ||
        hasPermission(ctx, 'finance:create') ||
        hasPermission(ctx, 'finance:update') ||
        hasPermission(ctx, 'content:create') ||
        hasPermission(ctx, 'meetings:manage') ||
        hasPermission(ctx, 'units:manage')
      );
  }
}

function canViewForModuleAndClassification(
  ctx: NonNullable<Express.Request['accessCtx']>,
  moduleName: string,
  classification: string
): boolean {
  if (classification === 'rahasia' || classification === 'terbatas') {
    const hasClassifiedAccess =
      hasPermission(ctx, 'correspondence:view') ||
      hasPermission(ctx, 'finance:view') ||
      hasPermission(ctx, 'audit:view') ||
      hasPermission(ctx, 'submissions:manage') ||
      hasPermission(ctx, 'units:manage');
    if (!hasClassifiedAccess) return false;
  }

  switch (moduleName) {
    case 'finance':
      return hasPermission(ctx, 'finance:view');
    case 'correspondence':
      return hasPermission(ctx, 'correspondence:view');
    case 'content':
      return hasPermission(ctx, 'content:view');
    case 'meetings':
      return hasPermission(ctx, 'meetings:view');
    default:
      return (
        hasPermission(ctx, 'correspondence:view') ||
        hasPermission(ctx, 'finance:view') ||
        hasPermission(ctx, 'units:manage') ||
        hasPermission(ctx, 'meetings:manage') ||
        hasPermission(ctx, 'content:create')
      );
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedUploadFile(file.mimetype, file.originalname)) {
      cb(new Error('Tipe berkas tidak diizinkan. Gunakan PDF, JPG, PNG, WEBP, DOC/DOCX, XLS/XLSX, CSV, atau TXT.'));
      return;
    }
    cb(null, true);
  },
});

operationsRoutes.post('/files/upload', upload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Berkas unggahan wajib dipilih.' });
    return;
  }
  const moduleName = typeof req.body.module === 'string' ? req.body.module : 'umum';
  const parsedUnitId = Number(req.body.unit_id);
  const unitId =
    Number.isFinite(parsedUnitId) && parsedUnitId > 0
      ? parsedUnitId
      : req.authUser!.primaryUnitId ?? 1;
  const classification = ['publik', 'internal', 'terbatas', 'rahasia'].includes(req.body.classification)
    ? req.body.classification
    : 'internal';

  if (!canUploadForModule(req.accessCtx!, moduleName)) {
    res.status(403).json({ error: 'Anda tidak memiliki izin mengunggah berkas pada modul ini.' });
    return;
  }

  if (!canAccessUnit(req.accessCtx!, unitId)) {
    res.status(403).json({ error: 'Tidak berhak mengunggah berkas untuk unit ini.' });
    return;
  }

  const safeName = sanitizeOriginalFilename(req.file.originalname);
  const normalizedMime = getNormalizedUploadMimeType(req.file.mimetype, req.file.originalname);
  const storageKey = `${crypto.randomUUID()}_${safeName}`;
  const contentBase64 = req.file.buffer.toString('base64');

  try {
    const attachmentId = await pgDb.insertReturningId(
      `INSERT INTO attachments (storage_key, original_name, mime_type, size_bytes, module, unit_id, classification, content_base64, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [storageKey, safeName, normalizedMime, req.file.size, moduleName, unitId, classification, contentBase64, req.authUser!.id]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'UNGGAH_BERKAS',
      entityType: 'attachments',
      entityId: attachmentId,
      unitId,
      outcome: 'berhasil',
      summary: `Berkas "${safeName}" (${classification}) diunggah pada modul ${moduleName} dan disimpan di Cloud SQL.`,
    });

    res.status(201).json({
      id: attachmentId,
      originalName: safeName,
      sizeBytes: req.file.size,
      mimeType: normalizedMime,
    });
  } catch (err) {
    console.error('[Upload Error]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan berkas unggahan di database. Silakan coba lagi.' });
  }
});

function getUserUnitIds(req: Express.Request): number[] {
  const unitSet = new Set<number>(getAssignedUnitIds(req.accessCtx!));
  if (req.authUser?.primaryUnitId) {
    unitSet.add(req.authUser.primaryUnitId);
  }
  return Array.from(unitSet);
}

operationsRoutes.get('/files/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const att = await pgDb.queryOne<{
      id: number;
      storage_key: string;
      original_name: string;
      mime_type: string;
      module: string;
      unit_id: number | null;
      classification: string;
      content_base64: string | null;
    }>(`SELECT * FROM attachments WHERE id = ?`, [id]);

    if (!att) {
      res.status(404).json({ error: 'Berkas tidak ditemukan.' });
      return;
    }

    let isMatchedLetterRecipient = false;
    if (att.module === 'correspondence') {
      const recRows = await pgDb.queryAll<CorrespondenceRecipientRow>(
        `SELECT cr.recipient_kind, cr.unit_id, cr.member_id, cr.user_id
         FROM correspondence c
         JOIN correspondence_recipients cr ON cr.correspondence_id = c.id
         WHERE c.attachment_id = ?`,
        [Number(att.id)]
      );

      isMatchedLetterRecipient = isCorrespondenceRecipientMatch(
        {
          userId: req.authUser!.id,
          memberId: req.authUser!.memberId,
          unitIds: getUserUnitIds(req),
        },
        recRows
      );
    }

    if (!isMatchedLetterRecipient) {
      if (!canViewForModuleAndClassification(req.accessCtx!, att.module, att.classification)) {
        await writeAuditLog(pgDb, {
          actorUserId: req.authUser!.id,
          actorLabel: req.authUser!.username,
          action: 'AKSES_BERKAS_DITOLAK',
          entityType: 'attachments',
          entityId: Number(att.id),
          unitId: att.unit_id != null ? Number(att.unit_id) : null,
          outcome: 'ditolak',
          summary: `Akses berkas "${att.original_name}" (${att.module}/${att.classification}) ditolak karena izin tidak mencukupi.`,
        });
        res.status(403).json({ error: 'Anda tidak memiliki hak akses untuk berkas atau klasifikasi ini.' });
        return;
      }

      if (att.unit_id && !canAccessUnit(req.accessCtx!, Number(att.unit_id))) {
        res.status(403).json({ error: 'Akses berkas lintas unit ditolak.' });
        return;
      }
    }

    const dbBuffer = att.content_base64 ? Buffer.from(att.content_base64, 'base64') : null;
    const targetPath = dbBuffer ? null : resolveSafeUploadPath(getUploadDir(), att.storage_key);
    if (!dbBuffer && (!targetPath || !fs.existsSync(targetPath))) {
      res.status(404).json({ error: 'Berkas fisik tidak ditemukan di penyimpanan.' });
      return;
    }

    if (att.classification === 'terbatas' || att.classification === 'rahasia' || att.module === 'finance') {
      await writeAuditLog(pgDb, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UNDUH_BERKAS_PRIVAT',
        entityType: 'attachments',
        entityId: Number(att.id),
        unitId: att.unit_id != null ? Number(att.unit_id) : null,
        outcome: 'berhasil',
        summary: `Mengunduh berkas "${att.original_name}" (${att.classification}).`,
      });
    }

    res.setHeader('Content-Type', att.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${att.original_name}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (dbBuffer) {
      res.setHeader('Content-Length', String(dbBuffer.length));
      res.end(dbBuffer);
      return;
    }
    fs.createReadStream(targetPath!).pipe(res);
  } catch (err) {
    console.error('[GET /files/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mengunduh berkas.' });
  }
});

// ==========================================
// KEUANGAN DPD & DPC + EKSPOR XLSX & PDF
// ==========================================

async function queryFilteredTransactions(
  db: DbExecutor,
  ctx: NonNullable<Express.Request['accessCtx']>,
  query: { unitId?: number | null; month?: number | null; year?: number | null; txType?: string }
): Promise<Array<Record<string, unknown>>> {
  const where: string[] = ['1=1'];
  const params: unknown[] = [];

  if (!hasGlobalDpdScope(ctx)) {
    const unitIds = getAssignedUnitIds(ctx);
    if (unitIds.length === 0) {
      return [];
    }
    where.push(`ft.unit_id IN (${unitIds.map(() => '?').join(',')})`);
    params.push(...unitIds);
  }

  if (query.unitId && Number.isFinite(query.unitId)) {
    if (!canAccessUnit(ctx, query.unitId)) {
      throw new Error('UNIT_FORBIDDEN');
    }
    where.push(`ft.unit_id = ?`);
    params.push(query.unitId);
  }
  if (query.year && Number.isFinite(query.year)) {
    where.push(`SUBSTRING(ft.tx_date, 1, 4) = ?`);
    params.push(String(query.year));
  }
  if (query.month && Number.isFinite(query.month) && query.month >= 1 && query.month <= 12) {
    where.push(`SUBSTRING(ft.tx_date, 6, 2) = ?`);
    params.push(String(query.month).padStart(2, '0'));
  }
  if (query.txType && ['pemasukan', 'pengeluaran'].includes(query.txType)) {
    where.push(`ft.tx_type = ?`);
    params.push(query.txType);
  }

  return db.queryAll<Record<string, unknown>>(
    `SELECT ft.*,
            fc.name AS category_name,
            fs.name AS funding_source_name,
            ou.name AS unit_name, ou.unit_type,
            a.original_name AS receipt_filename,
            u.username AS created_by_username
     FROM financial_transactions ft
     JOIN financial_categories fc ON fc.id = ft.category_id
     JOIN funding_sources fs ON fs.id = ft.funding_source_id
     JOIN organizational_units ou ON ou.id = ft.unit_id
     LEFT JOIN attachments a ON a.id = ft.receipt_attachment_id
     LEFT JOIN users u ON u.id = ft.created_by
     WHERE ${where.join(' AND ')}
     ORDER BY ft.tx_date DESC, ft.id DESC`,
    params
  );
}

operationsRoutes.get('/finance/meta', requirePermission('finance:view'), async (_req, res) => {
  try {
    const categories = await pgDb.queryAll(
      `SELECT * FROM financial_categories WHERE is_active = 1 ORDER BY id ASC`
    );
    const fundingSources = await pgDb.queryAll(
      `SELECT * FROM funding_sources WHERE is_active = 1 ORDER BY id ASC`
    );
    res.json({ categories, fundingSources });
  } catch (err) {
    console.error('[GET /finance/meta]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat referensi keuangan.' });
  }
});

operationsRoutes.get('/finance/transactions', requirePermission('finance:view'), async (req, res) => {
  try {
    const rows = await queryFilteredTransactions(pgDb, req.accessCtx!, {
      unitId: req.query.unitId ? Number(req.query.unitId) : null,
      month: req.query.month ? Number(req.query.month) : null,
      year: req.query.year ? Number(req.query.year) : null,
      txType: typeof req.query.txType === 'string' ? req.query.txType : '',
    });

    const summary = computeLedgerSummary(
      rows.map((r) => ({
        txType: r.tx_type as 'pemasukan' | 'pengeluaran',
        amount: Number(r.amount),
      })),
      0
    );

    res.json({
      transactions: rows.map((r) => ({ ...r, amount: Number(r.amount) })),
      summary,
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'UNIT_FORBIDDEN') {
      res.status(403).json({ error: 'Tidak berhak mengakses laporan keuangan unit lain.' });
      return;
    }
    console.error('[GET /finance/transactions]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat data keuangan.' });
  }
});

const txSchema = z.object({
  unit_id: z.number().int().positive(),
  period_id: z.number().int().positive().nullable().optional(),
  tx_type: z.enum(['pemasukan', 'pengeluaran']),
  category_id: z.number().int().positive(),
  funding_source_id: z.number().int().positive(),
  amount: z.union([z.number(), z.string()]),
  tx_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal transaksi wajib format YYYY-MM-DD.'),
  description: z.string().trim().min(4, 'Keterangan transaksi minimal 4 karakter.').max(400),
  receipt_attachment_id: z.number().int().positive().nullable().optional(),
  is_dummy: z.boolean().default(false),
});

operationsRoutes.post('/finance/transactions', requirePermission('finance:create'), async (req, res) => {
  const parsed = txSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Isian transaksi tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak mencatat transaksi untuk unit lain.' });
    return;
  }
  const amountCheck = validateTransactionAmount(d.amount);
  if (!amountCheck.ok) {
    res.status(400).json({ error: amountCheck.error });
    return;
  }

  try {
    const category = await pgDb.queryOne<{ id: number; tx_type: string }>(
      `SELECT id, tx_type FROM financial_categories WHERE id = ?`,
      [d.category_id]
    );
    if (!category || category.tx_type !== d.tx_type) {
      res.status(400).json({ error: 'Kategori transaksi tidak sesuai jenis pemasukan/pengeluaran.' });
      return;
    }

    const txId = await withTransaction(async (tx) => {
      const id = await tx.insertReturningId(
        `INSERT INTO financial_transactions
         (unit_id, period_id, tx_type, category_id, funding_source_id, amount, tx_date, description, receipt_attachment_id, approval_status, is_dummy, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'tercatat', ?, ?)`,
        [
          d.unit_id,
          d.period_id ?? 1,
          d.tx_type,
          d.category_id,
          d.funding_source_id,
          amountCheck.value,
          d.tx_date,
          d.description,
          d.receipt_attachment_id ?? null,
          d.is_dummy ? 1 : 0,
          req.authUser!.id,
        ]
      );

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'CATAT_TRANSAKSI_KEUANGAN',
        entityType: 'financial_transactions',
        entityId: id,
        unitId: d.unit_id,
        outcome: 'berhasil',
        summary: `Transaksi ${d.tx_type} sebesar Rp ${amountCheck.value.toLocaleString('id-ID')} dicatat pada unit #${d.unit_id}.`,
      });
      return id;
    });

    res.status(201).json({ id: txId });
  } catch (err) {
    console.error('[POST /finance/transactions]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal mencatat transaksi keuangan.' });
  }
});

const txUpdateSchema = txSchema.extend({
  remove_receipt: z.boolean().optional().default(false),
});

operationsRoutes.put('/finance/transactions/:id', requirePermission('finance:update'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: 'ID transaksi tidak valid.' });
    return;
  }

  try {
    const existing = await pgDb.queryOne<{
      id: number;
      unit_id: number;
      tx_type: 'pemasukan' | 'pengeluaran';
      category_id: number;
      funding_source_id: number;
      amount: string | number;
      tx_date: string;
      description: string;
      receipt_attachment_id: number | null;
      is_dummy: number;
    }>(`SELECT * FROM financial_transactions WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json({ error: 'Transaksi keuangan tidak ditemukan.' });
      return;
    }

    if (!canUserModifyFinanceTransaction(req.accessCtx!, Number(existing.unit_id), 'update')) {
      res.status(403).json({
        error: 'Hanya Superadmin, Ketua DPD/DPC, atau Bendahara DPD/DPC pada unit terkait yang dapat mengubah data keuangan.',
      });
      return;
    }

    const parsed = txUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Pembaruan data transaksi tidak valid.' });
      return;
    }
    const d = parsed.data;
    if (!canUserModifyFinanceTransaction(req.accessCtx!, d.unit_id, 'update')) {
      res.status(403).json({ error: 'Tidak berhak memindahkan transaksi keuangan ke unit tersebut.' });
      return;
    }

    const amountCheck = validateTransactionAmount(d.amount);
    if (!amountCheck.ok) {
      res.status(400).json({ error: amountCheck.error });
      return;
    }

    const category = await pgDb.queryOne<{ id: number; tx_type: string }>(
      `SELECT id, tx_type FROM financial_categories WHERE id = ?`,
      [d.category_id]
    );
    if (!category || category.tx_type !== d.tx_type) {
      res.status(400).json({ error: 'Kategori transaksi tidak sesuai jenis pemasukan/pengeluaran.' });
      return;
    }

    const nextReceiptId = d.remove_receipt
      ? null
      : d.receipt_attachment_id !== undefined
        ? d.receipt_attachment_id
        : existing.receipt_attachment_id;

    await withTransaction(async (tx) => {
      await tx.exec(
        `UPDATE financial_transactions
         SET unit_id = ?, tx_type = ?, category_id = ?, funding_source_id = ?, amount = ?,
             tx_date = ?, description = ?, receipt_attachment_id = ?, is_dummy = ?, updated_at = ?
         WHERE id = ?`,
        [
          d.unit_id,
          d.tx_type,
          d.category_id,
          d.funding_source_id,
          amountCheck.value,
          d.tx_date,
          d.description,
          nextReceiptId,
          d.is_dummy ? 1 : 0,
          nowSqlTimestamp(),
          id,
        ]
      );

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_TRANSAKSI_KEUANGAN',
        entityType: 'financial_transactions',
        entityId: id,
        unitId: d.unit_id,
        outcome: 'berhasil',
        summary: `Transaksi keuangan #${id} diperbarui (${d.tx_type} Rp ${amountCheck.value.toLocaleString('id-ID')}).`,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /finance/transactions/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui transaksi keuangan.' });
  }
});

operationsRoutes.delete('/finance/transactions/:id', requirePermission('finance:delete'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: 'ID transaksi tidak valid.' });
    return;
  }

  try {
    const existing = await pgDb.queryOne<{
      id: number;
      unit_id: number;
      tx_type: string;
      amount: string | number;
      description: string;
    }>(`SELECT id, unit_id, tx_type, amount, description FROM financial_transactions WHERE id = ?`, [id]);
    if (!existing) {
      res.status(404).json({ error: 'Transaksi keuangan tidak ditemukan.' });
      return;
    }

    if (!canUserModifyFinanceTransaction(req.accessCtx!, Number(existing.unit_id), 'delete')) {
      res.status(403).json({
        error: 'Hanya Superadmin, Ketua DPD/DPC, atau Bendahara DPD/DPC pada unit terkait yang dapat menghapus data keuangan.',
      });
      return;
    }

    await withTransaction(async (tx) => {
      await tx.exec(`DELETE FROM financial_transactions WHERE id = ?`, [id]);
      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'HAPUS_TRANSAKSI_KEUANGAN',
        entityType: 'financial_transactions',
        entityId: id,
        unitId: Number(existing.unit_id),
        outcome: 'berhasil',
        summary: `Transaksi #${id} (${existing.tx_type} Rp ${Number(existing.amount).toLocaleString('id-ID')}: "${existing.description}") dihapus.`,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[DELETE /finance/transactions/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menghapus transaksi keuangan.' });
  }
});

operationsRoutes.patch('/finance/transactions/:id/approve-public', requirePermission('finance:approve_public'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ approval_status: z.enum(['tercatat', 'disetujui_publik']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status persetujuan tidak valid.' });
    return;
  }
  try {
    const row = await pgDb.queryOne<{ id: number; unit_id: number }>(
      `SELECT id, unit_id FROM financial_transactions WHERE id = ?`,
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      return;
    }

    if (!canUserApprovePublicFinance(req.accessCtx!, Number(row.unit_id))) {
      res.status(403).json({
        error: 'Anda hanya dapat menyetujui publikasi catatan keuangan pada unit yang menjadi wewenang Anda.',
      });
      return;
    }

    const ts = nowSqlTimestamp();
    await pgDb.exec(
      `UPDATE financial_transactions
       SET approval_status = ?, approved_by = ?, approved_at = ?, updated_at = ?
       WHERE id = ?`,
      [parsed.data.approval_status, req.authUser!.id, ts, ts, id]
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'PERSETUJUAN_KEUANGAN_PUBLIK',
      entityType: 'financial_transactions',
      entityId: id,
      unitId: Number(row.unit_id),
      outcome: 'berhasil',
      summary: `Status publikasi transaksi #${id} diatur menjadi ${parsed.data.approval_status}.`,
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /finance/transactions/:id/approve-public]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui status publikasi transaksi.' });
  }
});

operationsRoutes.get('/finance/export/xlsx', requirePermission('finance:export'), async (req, res) => {
  try {
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;
    const month = req.query.month ? Number(req.query.month) : null;
    const year = req.query.year ? Number(req.query.year) : null;
    const rows = await queryFilteredTransactions(pgDb, req.accessCtx!, { unitId, month, year });
    const summary = computeLedgerSummary(
      rows.map((r) => ({ txType: r.tx_type as 'pemasukan' | 'pengeluaran', amount: Number(r.amount) })),
      0
    );

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Laporan Keuangan');
    ws.addRow(['LAPORAN KEUANGAN SISPKA DPD 9 JEMBER']);
    ws.addRow([`Filter: Tahun=${year || 'Semua'} | Bulan=${month || 'Semua'} | Unit=${unitId || 'Sesuai Cakupan'}`]);
    ws.addRow([
      `Total Pemasukan: Rp ${summary.totalIncome.toLocaleString('id-ID')}`,
      `Total Pengeluaran: Rp ${summary.totalExpense.toLocaleString('id-ID')}`,
      `Saldo: Rp ${summary.balance.toLocaleString('id-ID')}`,
    ]);
    ws.addRow([]);
    ws.addRow(['Tanggal', 'Unit', 'Jenis', 'Kategori', 'Sumber Dana', 'Nominal (IDR)', 'Keterangan', 'Status Publik', 'Bukti']);

    for (const r of rows) {
      ws.addRow([
        r.tx_date,
        r.unit_name,
        r.tx_type,
        r.category_name,
        r.funding_source_name,
        Number(r.amount),
        r.description,
        r.approval_status,
        r.receipt_filename || 'Tidak ada lampiran',
      ]);
    }

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'EKSPOR_KEUANGAN_XLSX',
      entityType: 'financial_transactions',
      unitId,
      outcome: 'berhasil',
      summary: `Mengekspor ${rows.length} transaksi keuangan ke Excel (.xlsx).`,
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="laporan-keuangan-dpd9-jember.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch {
    res.status(403).json({ error: 'Tidak berhak mengekspor laporan keuangan tersebut.' });
  }
});

operationsRoutes.get('/finance/export/pdf', requirePermission('finance:export'), async (req, res) => {
  try {
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;
    const month = req.query.month ? Number(req.query.month) : null;
    const year = req.query.year ? Number(req.query.year) : null;
    const rows = await queryFilteredTransactions(pgDb, req.accessCtx!, { unitId, month, year });
    const summary = computeLedgerSummary(
      rows.map((r) => ({ txType: r.tx_type as 'pemasukan' | 'pengeluaran', amount: Number(r.amount) })),
      0
    );

    await writeAuditLog(pgDb, {
      actorUserId: req.authUser!.id,
      actorLabel: req.authUser!.username,
      action: 'EKSPOR_KEUANGAN_PDF',
      entityType: 'financial_transactions',
      unitId,
      outcome: 'berhasil',
      summary: `Mengekspor ${rows.length} transaksi keuangan ke PDF.`,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="laporan-keuangan-dpd9-jember.pdf"');

    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);
    doc.fontSize(15).text('SISPKA DPD 9 JEMBER — LAPORAN KEUANGAN INTERNAL', { align: 'left' });
    doc.fontSize(9).fillColor('#555555').text(`Dicetak oleh: ${req.authUser!.username} | Filter: Tahun=${year || 'Semua'}, Bulan=${month || 'Semua'}`);
    doc.moveDown(0.8);
    doc.fontSize(10).fillColor('#111111').text(
      `Total Pemasukan: Rp ${summary.totalIncome.toLocaleString('id-ID')}   |   Total Pengeluaran: Rp ${summary.totalExpense.toLocaleString('id-ID')}   |   Saldo: Rp ${summary.balance.toLocaleString('id-ID')}`
    );
    doc.moveDown(0.8);

    if (rows.length === 0) {
      doc.fontSize(10).text('Tidak ada transaksi pada periode/filter yang dipilih.');
    } else {
      for (const r of rows.slice(0, 120)) {
        doc
          .fontSize(9)
          .fillColor('#111111')
          .text(
            `${r.tx_date} | ${r.unit_name} | ${String(r.tx_type).toUpperCase()} | Rp ${Number(r.amount).toLocaleString('id-ID')} | ${r.category_name}`
          );
        doc.fontSize(8).fillColor('#444444').text(`   ${r.description} (Status: ${r.approval_status})`);
        doc.moveDown(0.35);
      }
    }
    doc.end();
  } catch {
    res.status(403).json({ error: 'Tidak berhak mengekspor laporan keuangan tersebut.' });
  }
});

// ==========================================
// SURAT-MENYURAT & ARSIP DOKUMEN
// ==========================================

operationsRoutes.get('/correspondence/next-number', requirePermission('correspondence:manage'), async (req, res) => {
  try {
    const unitId = Number(req.query.unitId) || req.authUser!.primaryUnitId || 1;
    const direction = req.query.direction === 'masuk' ? 'masuk' : 'keluar';

    const unit = await pgDb.queryOne<{ code: string }>(
      `SELECT code FROM organizational_units WHERE id = ?`,
      [unitId]
    );
    const cfg = await pgDb.queryOne<{ value_json: string }>(
      `SELECT value_json FROM system_configs WHERE key = 'letter_number_pattern'`
    );
    const parsedCfg = cfg
      ? (JSON.parse(cfg.value_json) as { incomingPattern: string; outgoingPattern: string })
      : { incomingPattern: '{NO}/SM/{UNIT}/{BLN_ROMAWI}/{THN}', outgoingPattern: '{NO}/SK/{UNIT}/{BLN_ROMAWI}/{THN}' };

    const countRow = await pgDb.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM correspondence WHERE unit_id = ? AND direction = ?`,
      [unitId, direction]
    );

    const now = new Date();
    const pattern = direction === 'masuk' ? parsedCfg.incomingPattern : parsedCfg.outgoingPattern;
    const suggestion = formatLetterNumberPattern(pattern, {
      seq: Number(countRow?.cnt ?? 0) + 1,
      unitCode: unit?.code || 'DPD-9-JBR',
      directionCode: direction === 'masuk' ? 'SM' : 'SK',
      month: now.getMonth() + 1,
      year: now.getFullYear(),
    });

    res.json({ suggestion, pattern });
  } catch (err) {
    console.error('[GET /correspondence/next-number]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal membuat saran nomor surat.' });
  }
});

operationsRoutes.get('/correspondence/recipients-directory', requirePermission('correspondence:manage'), async (_req, res) => {
  try {
    const dpcUnits = await pgDb.queryAll<{ id: number; code: string; name: string; status: string }>(
      `SELECT id, code, name, status
       FROM organizational_units
       WHERE unit_type = 'DPC' AND status != 'nonaktif'
       ORDER BY name ASC`
    );

    const pengurus = await pgDb.queryAll<{
      user_id: number;
      username: string;
      primary_unit_id: number | null;
      member_id: number | null;
      full_name: string | null;
      internal_code: string | null;
      official_number_placeholder: string | null;
      unit_name: string | null;
      role_names: string | null;
    }>(
      `SELECT u.id AS user_id, u.username, u.primary_unit_id,
              m.id AS member_id, m.full_name, m.internal_code, m.official_number_placeholder,
              MIN(ou.name) AS unit_name,
              STRING_AGG(DISTINCT r.name, ',') AS role_names
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN members m ON m.id = u.member_id
       LEFT JOIN organizational_units ou ON ou.id = COALESCE(ur.unit_id, u.primary_unit_id)
       WHERE u.status = 'aktif'
         AND r.code IN ('ketua_dpd', 'wakil_ketua_dpd', 'sekretaris_dpd', 'bendahara_dpd', 'pengurus_dpd', 'ketua_dpc', 'sekretaris_dpc', 'bendahara_dpc', 'pengurus_dpc')
       GROUP BY u.id, u.username, u.primary_unit_id, m.id, m.full_name, m.internal_code, m.official_number_placeholder
       ORDER BY COALESCE(m.full_name, u.username) ASC`
    );

    const anggota = await pgDb.queryAll<{
      id: number;
      full_name: string;
      internal_code: string;
      official_number_placeholder: string | null;
      unit_id: number;
      membership_status: string;
      unit_name: string;
      user_id: number | null;
      username: string | null;
      user_status: string | null;
    }>(
      `SELECT m.id, m.full_name, m.internal_code, m.official_number_placeholder, m.unit_id, m.membership_status,
              ou.name AS unit_name,
              u.id AS user_id, u.username, u.status AS user_status
       FROM members m
       JOIN organizational_units ou ON ou.id = m.unit_id
       LEFT JOIN users u ON u.member_id = m.id
       WHERE m.membership_status != 'nonaktif'
       ORDER BY m.full_name ASC`
    );

    res.json({
      dpcUnits,
      pengurus: pengurus.map((p) => ({
        ...p,
        user_id: Number(p.user_id),
        display_name: p.full_name || p.username,
        nipp: p.internal_code
          ? getMemberDisplayCode({
              internal_code: p.internal_code,
              official_number_placeholder: p.official_number_placeholder,
            })
          : null,
      })),
      anggota: anggota.map((a) => ({
        ...a,
        id: Number(a.id),
        unit_id: Number(a.unit_id),
        user_id: a.user_id != null ? Number(a.user_id) : null,
        nipp: getMemberDisplayCode({
          internal_code: a.internal_code,
          official_number_placeholder: a.official_number_placeholder,
        }),
      })),
    });
  } catch (err) {
    console.error('[GET /correspondence/recipients-directory]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat direktori penerima surat.' });
  }
});

operationsRoutes.get('/correspondence/inbox', async (req, res) => {
  try {
    const unitIds = getUserUnitIds(req);
    const memberId = req.authUser!.memberId;
    const userId = req.authUser!.id;

    const clauses: string[] = [`cr.user_id = ?`];
    const params: unknown[] = [userId];

    if (memberId !== null) {
      clauses.push(`cr.member_id = ?`);
      params.push(memberId);
    }
    if (unitIds.length > 0) {
      clauses.push(`(cr.recipient_kind = 'dpc' AND cr.unit_id IN (${unitIds.map(() => '?').join(',')}))`);
      params.push(...unitIds);
    }

    const letters = await pgDb.queryAll(
      `SELECT DISTINCT c.*, ou.name AS unit_name, a.original_name AS attachment_name,
              u_sender.username AS sender_username,
              CASE WHEN reads.read_at IS NOT NULL THEN 1 ELSE 0 END AS is_read,
              reads.read_at
       FROM correspondence c
       JOIN correspondence_recipients cr ON cr.correspondence_id = c.id
       JOIN organizational_units ou ON ou.id = c.unit_id
       LEFT JOIN attachments a ON a.id = c.attachment_id
       LEFT JOIN users u_sender ON u_sender.id = c.created_by
       LEFT JOIN correspondence_reads reads ON reads.correspondence_id = c.id AND reads.user_id = ?
       WHERE (${clauses.join(' OR ')})
       ORDER BY c.letter_date DESC, c.id DESC
       LIMIT 150`,
      [userId, ...params]
    );

    res.json({ letters });
  } catch (err) {
    console.error('[GET /correspondence/inbox]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat kotak surat masuk.' });
  }
});

operationsRoutes.post('/correspondence/:id/read', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const letter = await pgDb.queryOne<{ id: number; unit_id: number }>(
      `SELECT id, unit_id FROM correspondence WHERE id = ?`,
      [id]
    );
    if (!letter) {
      res.status(404).json({ error: 'Surat tidak ditemukan.' });
      return;
    }

    const recRows = await pgDb.queryAll<CorrespondenceRecipientRow>(
      `SELECT recipient_kind, unit_id, member_id, user_id FROM correspondence_recipients WHERE correspondence_id = ?`,
      [id]
    );

    const isRecipient = isCorrespondenceRecipientMatch(
      {
        userId: req.authUser!.id,
        memberId: req.authUser!.memberId,
        unitIds: getUserUnitIds(req),
      },
      recRows
    );

    if (!isRecipient && !hasPermission(req.accessCtx!, 'correspondence:view')) {
      res.status(403).json({ error: 'Anda tidak berhak menandai surat ini.' });
      return;
    }

    await pgDb.exec(
      `INSERT INTO correspondence_reads (correspondence_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING`,
      [id, req.authUser!.id]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /correspondence/:id/read]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menandai surat dibaca.' });
  }
});

operationsRoutes.get('/correspondence', requirePermission('correspondence:view'), async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const direction = typeof req.query.direction === 'string' ? req.query.direction : '';

    const where: string[] = ['1=1'];
    const params: unknown[] = [];

    if (!hasGlobalDpdScope(req.accessCtx!)) {
      const unitIds = getUserUnitIds(req);
      if (unitIds.length > 0) {
        where.push(`((c.unit_id IN (${unitIds.map(() => '?').join(',')}) AND c.classification != 'rahasia') OR c.created_by = ?)`);
        params.push(...unitIds, req.authUser!.id);
      } else {
        where.push(`c.created_by = ?`);
        params.push(req.authUser!.id);
      }
    }
    if (direction && ['masuk', 'keluar'].includes(direction)) {
      where.push(`c.direction = ?`);
      params.push(direction);
    }
    if (q) {
      where.push(`(c.subject ILIKE ? OR c.letter_number ILIKE ? OR c.counterparty ILIKE ? OR COALESCE(c.recipient_summary, '') ILIKE ?)`);
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }

    const rows = await pgDb.queryAll(
      `SELECT c.*, ou.name AS unit_name, a.original_name AS attachment_name, u_sender.username AS sender_username
       FROM correspondence c
       JOIN organizational_units ou ON ou.id = c.unit_id
       LEFT JOIN attachments a ON a.id = c.attachment_id
       LEFT JOIN users u_sender ON u_sender.id = c.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY c.letter_date DESC, c.id DESC
       LIMIT 150`,
      params
    );

    res.json({ letters: rows });
  } catch (err) {
    console.error('[GET /correspondence]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar surat.' });
  }
});

const letterSchema = z.object({
  direction: z.enum(['masuk', 'keluar']),
  letter_number: z.string().trim().min(2, 'Nomor surat wajib diisi.').max(100),
  number_pattern_used: z.string().trim().max(120).optional(),
  letter_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal surat wajib format YYYY-MM-DD.'),
  subject: z.string().trim().min(3, 'Perihal surat minimal 3 karakter.').max(200),
  body: z.string().trim().max(20000).optional().default(''),
  counterparty: z.string().trim().max(160).optional(),
  recipient_mode: z.enum(['arsip', 'eksternal', 'dpc', 'pengurus', 'anggota']).default('dpc'),
  recipient_unit_ids: z.array(z.number().int().positive()).optional(),
  recipient_user_ids: z.array(z.number().int().positive()).optional(),
  recipient_member_ids: z.array(z.number().int().positive()).optional(),
  unit_id: z.number().int().positive(),
  period_id: z.number().int().positive().nullable().optional(),
  classification: z.enum(['biasa', 'terbatas', 'rahasia']).default('biasa'),
  follow_up_status: z.enum(['perlu_tindak_lanjut', 'diproses', 'selesai', 'diarsipkan']).default('perlu_tindak_lanjut'),
  attachment_id: z.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(500).optional(),
});

operationsRoutes.post('/correspondence', requirePermission('correspondence:manage'), async (req, res) => {
  const parsed = letterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Metadata surat tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak mencatat atau mengirim surat untuk unit di luar cakupan Anda.' });
    return;
  }

  const unitIds = Array.from(new Set(d.recipient_unit_ids || []));
  const userIds = Array.from(new Set(d.recipient_user_ids || []));
  const memberIds = Array.from(new Set(d.recipient_member_ids || []));

  const check = validateCorrespondenceSubmission({
    direction: d.direction,
    recipientMode: d.recipient_mode,
    body: d.body,
    counterparty: d.counterparty,
    recipientUnitIds: unitIds,
    recipientUserIds: userIds,
    recipientMemberIds: memberIds,
  });

  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  try {
    const result = await withTransaction(async (tx) => {
      let recipientSummary = '';
      const notifyUserIds = new Set<number>();

      if (check.mode === 'archive') {
        recipientSummary = 'Arsip Dokumen Internal';
      } else if (check.effectiveRecipientMode === 'eksternal') {
        recipientSummary = d.counterparty?.trim() || 'Pihak Eksternal';
      } else if (check.effectiveRecipientMode === 'dpc') {
        const units = await tx.queryAll<{ id: number; name: string }>(
          `SELECT id, name FROM organizational_units WHERE id IN (${unitIds.map(() => '?').join(',')})`,
          unitIds
        );
        recipientSummary = `DPC: ${units.map((u) => u.name).join(', ')}`;

        const matchedUsers = await tx.queryAll<{ id: number }>(
          `SELECT DISTINCT u.id
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id
           WHERE u.status = 'aktif'
             AND (u.primary_unit_id IN (${unitIds.map(() => '?').join(',')})
                  OR ur.unit_id IN (${unitIds.map(() => '?').join(',')}))`,
          [...unitIds, ...unitIds]
        );
        for (const u of matchedUsers) notifyUserIds.add(Number(u.id));
      } else if (check.effectiveRecipientMode === 'pengurus') {
        const users = await tx.queryAll<{ id: number; display_name: string }>(
          `SELECT u.id, COALESCE(m.full_name, u.username) AS display_name
           FROM users u
           LEFT JOIN members m ON m.id = u.member_id
           WHERE u.id IN (${userIds.map(() => '?').join(',')}) AND u.status = 'aktif'`,
          userIds
        );
        recipientSummary = `Pengurus: ${users.map((u) => u.display_name).join(', ')}`;
        for (const u of users) notifyUserIds.add(Number(u.id));
      } else if (check.effectiveRecipientMode === 'anggota') {
        const members = await tx.queryAll<{
          id: number;
          full_name: string;
          internal_code: string;
          official_number_placeholder: string | null;
          user_id: number | null;
        }>(
          `SELECT m.id, m.full_name, m.internal_code, m.official_number_placeholder, u.id AS user_id
           FROM members m
           LEFT JOIN users u ON u.member_id = m.id AND u.status = 'aktif'
           WHERE m.id IN (${memberIds.map(() => '?').join(',')})`,
          memberIds
        );
        recipientSummary = `Anggota: ${members
          .map(
            (m) =>
              `${m.full_name} (${getMemberDisplayCode({
                internal_code: m.internal_code,
                official_number_placeholder: m.official_number_placeholder,
              })})`
          )
          .join(', ')}`;
        for (const m of members) {
          if (m.user_id) notifyUserIds.add(Number(m.user_id));
        }
      }

      const counterpartyValue = (
        check.mode === 'archive' ? 'Arsip Internal' : d.counterparty?.trim() || recipientSummary
      ).slice(0, 160);
      const followUpStatus = check.mode === 'archive' ? 'diarsipkan' : d.follow_up_status;

      const letterId = await tx.insertReturningId(
        `INSERT INTO correspondence
         (direction, letter_number, number_pattern_used, letter_date, subject, body, counterparty, recipient_mode, recipient_summary,
          unit_id, period_id, classification, follow_up_status, attachment_id, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.direction,
          d.letter_number,
          d.number_pattern_used || null,
          d.letter_date,
          d.subject,
          check.effectiveBody,
          counterpartyValue,
          check.effectiveRecipientMode,
          recipientSummary || counterpartyValue,
          d.unit_id,
          d.period_id ?? 1,
          d.classification,
          followUpStatus,
          d.attachment_id ?? null,
          d.notes || null,
          req.authUser!.id,
        ]
      );

      if (check.shouldSendToRecipients) {
        if (check.effectiveRecipientMode === 'dpc') {
          for (const uId of unitIds) {
            await tx.exec(
              `INSERT INTO correspondence_recipients (correspondence_id, recipient_kind, unit_id, member_id, user_id)
               VALUES (?, 'dpc', ?, NULL, NULL)`,
              [letterId, uId]
            );
          }
        } else if (check.effectiveRecipientMode === 'pengurus') {
          for (const uId of userIds) {
            await tx.exec(
              `INSERT INTO correspondence_recipients (correspondence_id, recipient_kind, unit_id, member_id, user_id)
               VALUES (?, 'pengurus', NULL, NULL, ?)`,
              [letterId, uId]
            );
          }
        } else if (check.effectiveRecipientMode === 'anggota') {
          const memberAccountRows = await tx.queryAll<{ id: number; member_id: number }>(
            `SELECT id, member_id FROM users WHERE member_id IN (${memberIds.map(() => '?').join(',')}) AND status = 'aktif'`,
            memberIds
          );
          const memberToUser = new Map<number, number>(
            memberAccountRows.map((r) => [Number(r.member_id), Number(r.id)])
          );
          for (const mId of memberIds) {
            await tx.exec(
              `INSERT INTO correspondence_recipients (correspondence_id, recipient_kind, unit_id, member_id, user_id)
               VALUES (?, 'anggota', NULL, ?, ?)`,
              [letterId, mId, memberToUser.get(mId) ?? null]
            );
          }
        }

        for (const targetUid of notifyUserIds) {
          await createInternalNotification(tx, {
            userId: targetUid,
            category: 'surat',
            title: `Surat Baru: ${d.subject}`,
            body: `Nomor ${d.letter_number} (${d.classification}) telah dikirim ke kotak surat Anda.`,
            linkTab: 'operations',
          });
        }
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: check.mode === 'archive' ? 'ARSIP_DOKUMEN' : 'KIRIM_SURAT',
        entityType: 'correspondence',
        entityId: letterId,
        unitId: d.unit_id,
        outcome: 'berhasil',
        summary:
          check.mode === 'archive'
            ? `Dokumen arsip (${d.letter_number}) — "${d.subject}" disimpan langsung ke riwayat arsip.`
            : `Surat dikirim (${d.letter_number}) — "${d.subject}" (${check.effectiveRecipientMode}: ${counterpartyValue}).`,
      });

      return { id: letterId, mode: check.mode, deliveredUsersCount: notifyUserIds.size };
    });

    res.status(201).json(result);
  } catch (err) {
    console.error('[POST /correspondence]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan surat/arsip.' });
  }
});

operationsRoutes.patch('/correspondence/:id/status', requirePermission('correspondence:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({
      follow_up_status: z.enum(['perlu_tindak_lanjut', 'diproses', 'selesai', 'diarsipkan']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status surat tidak valid.' });
    return;
  }
  try {
    const row = await pgDb.queryOne<{ id: number; unit_id: number }>(
      `SELECT id, unit_id FROM correspondence WHERE id = ?`,
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'Surat tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(row.unit_id))) {
      res.status(403).json({ error: 'Akses lintas unit ditolak.' });
      return;
    }
    await pgDb.exec(`UPDATE correspondence SET follow_up_status = ?, updated_at = ? WHERE id = ?`, [
      parsed.data.follow_up_status,
      nowSqlTimestamp(),
      id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /correspondence/:id/status]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui status surat.' });
  }
});

// ==========================================
// RAPAT, TINDAK LANJUT & NOTIFIKASI INTERNAL
// ==========================================

operationsRoutes.get('/meetings', requirePermission('meetings:view'), async (req, res) => {
  try {
    const isGlobal = hasGlobalDpdScope(req.accessCtx!);
    const unitIds = getAssignedUnitIds(req.accessCtx!);
    const where = isGlobal
      ? '1=1'
      : unitIds.length > 0
        ? `m.unit_id IN (${unitIds.map(() => '?').join(',')})`
        : '1=0';
    const params = isGlobal ? [] : unitIds;

    const meetings = await pgDb.queryAll(
      `SELECT m.*, ou.name AS unit_name
       FROM meetings m
       JOIN organizational_units ou ON ou.id = m.unit_id
       WHERE ${where}
       ORDER BY m.scheduled_at DESC`,
      params
    );

    const actionItems = await pgDb.queryAll(
      `SELECT ai.*, u.username AS assigned_username, ou.name AS unit_name
       FROM action_items ai
       LEFT JOIN users u ON u.id = ai.assigned_user_id
       JOIN organizational_units ou ON ou.id = ai.unit_id
       ORDER BY ai.id DESC
       LIMIT 100`
    );

    res.json({ meetings, actionItems });
  } catch (err) {
    console.error('[GET /meetings]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat jadwal rapat.' });
  }
});

const meetingSchema = z.object({
  title: z.string().trim().min(3).max(160),
  unit_id: z.number().int().positive(),
  period_id: z.number().int().positive().nullable().optional(),
  meeting_type: z.enum(['internal', 'terbuka']).default('internal'),
  scheduled_at: z.string().min(8),
  location_or_link: z.string().trim().min(2).max(200),
  agenda: z.string().trim().min(5).max(1500),
});

operationsRoutes.post('/meetings', requirePermission('meetings:manage'), async (req, res) => {
  const parsed = meetingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Data rapat tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak membuat rapat untuk unit lain.' });
    return;
  }
  try {
    const meetingId = await withTransaction(async (tx) => {
      const id = await tx.insertReturningId(
        `INSERT INTO meetings (title, unit_id, period_id, meeting_type, scheduled_at, location_or_link, agenda, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [d.title, d.unit_id, d.period_id ?? 1, d.meeting_type, d.scheduled_at, d.location_or_link, d.agenda, req.authUser!.id]
      );

      const users = await tx.queryAll<{ id: number }>(
        `SELECT id FROM users WHERE status = 'aktif' AND (primary_unit_id = ? OR ? = 1)`,
        [d.unit_id, d.unit_id]
      );
      for (const u of users) {
        if (Number(u.id) === req.authUser!.id) continue;
        await createInternalNotification(tx, {
          userId: Number(u.id),
          category: 'rapat',
          title: 'Undangan Rapat Internal',
          body: `Agenda "${d.title}" dijadwalkan pada ${d.scheduled_at.replace('T', ' ')}.`,
          linkTab: 'meetings',
        });
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'BUAT_RAPAT',
        entityType: 'meetings',
        entityId: id,
        unitId: d.unit_id,
        outcome: 'berhasil',
        summary: `Rapat "${d.title}" dijadwalkan.`,
      });
      return id;
    });

    res.status(201).json({ id: meetingId });
  } catch (err) {
    console.error('[POST /meetings]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal membuat jadwal rapat.' });
  }
});

operationsRoutes.patch('/meetings/:id/minutes', requirePermission('meetings:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({
      minutes_summary: z.string().trim().max(4000),
      status: z.enum(['dijadwalkan', 'berlangsung', 'selesai', 'dibatalkan']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Isian notulen rapat tidak valid.' });
    return;
  }
  try {
    const row = await pgDb.queryOne<{ id: number; unit_id: number }>(
      `SELECT id, unit_id FROM meetings WHERE id = ?`,
      [id]
    );
    if (!row) {
      res.status(404).json({ error: 'Rapat tidak ditemukan.' });
      return;
    }
    if (!canAccessUnit(req.accessCtx!, Number(row.unit_id))) {
      res.status(403).json({ error: 'Akses lintas unit ditolak.' });
      return;
    }
    await pgDb.exec(`UPDATE meetings SET minutes_summary = ?, status = ?, updated_at = ? WHERE id = ?`, [
      parsed.data.minutes_summary,
      parsed.data.status,
      nowSqlTimestamp(),
      id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /meetings/:id/minutes]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan notulen rapat.' });
  }
});

operationsRoutes.post('/action-items', requirePermission('meetings:manage'), async (req, res) => {
  const parsed = z
    .object({
      meeting_id: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(3).max(200),
      assigned_user_id: z.number().int().positive().nullable().optional(),
      unit_id: z.number().int().positive(),
      due_date: z.string().nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data tindak lanjut tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (!canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak menambah tindak lanjut unit lain.' });
    return;
  }
  try {
    const id = await pgDb.insertReturningId(
      `INSERT INTO action_items (meeting_id, title, assigned_user_id, unit_id, due_date, status, created_by)
       VALUES (?, ?, ?, ?, ?, 'terbuka', ?)`,
      [d.meeting_id ?? null, d.title, d.assigned_user_id ?? null, d.unit_id, d.due_date || null, req.authUser!.id]
    );

    if (d.assigned_user_id) {
      await createInternalNotification(pgDb, {
        userId: d.assigned_user_id,
        category: 'tugas',
        title: 'Penugasan Tindak Lanjut',
        body: `Anda ditugaskan untuk tindak lanjut: "${d.title}".`,
        linkTab: 'meetings',
      });
    }
    res.status(201).json({ id });
  } catch (err) {
    console.error('[POST /action-items]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menambahkan tindak lanjut.' });
  }
});

operationsRoutes.patch('/action-items/:id/status', requirePermission('meetings:view'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ status: z.enum(['terbuka', 'dikerjakan', 'selesai']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status tindak lanjut tidak valid.' });
    return;
  }
  try {
    const item = await pgDb.queryOne<{ id: number; unit_id: number; assigned_user_id: number | null }>(
      `SELECT * FROM action_items WHERE id = ?`,
      [id]
    );
    if (!item) {
      res.status(404).json({ error: 'Tindak lanjut tidak ditemukan.' });
      return;
    }
    if (
      !canAccessUnit(req.accessCtx!, Number(item.unit_id)) &&
      Number(item.assigned_user_id) !== req.authUser!.id
    ) {
      res.status(403).json({ error: 'Tidak berhak memperbarui tugas ini.' });
      return;
    }
    await pgDb.exec(`UPDATE action_items SET status = ?, updated_at = ? WHERE id = ?`, [
      parsed.data.status,
      nowSqlTimestamp(),
      id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /action-items/:id/status]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui status tindak lanjut.' });
  }
});

operationsRoutes.get('/notifications', async (req, res) => {
  try {
    const notifications = await pgDb.queryAll(
      `SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60`,
      [req.authUser!.id]
    );
    const pref = (await pgDb.queryOne(
      `SELECT * FROM notification_preferences WHERE user_id = ?`,
      [req.authUser!.id]
    )) || {
      user_id: req.authUser!.id,
      in_app_enabled: 1,
      email_adapter_enabled: 0,
      sms_adapter_enabled: 0,
    };
    res.json({
      notifications,
      preferences: pref,
      externalAdaptersStatus: {
        emailConfigured: Boolean(process.env.SMTP_HOST),
        whatsappConfigured: Boolean(process.env.WHATSAPP_GATEWAY_URL),
        note: 'Kanal email/SMS/push eksternal belum terhubung ke provider resmi; notifikasi aktif tersimpan sebagai notifikasi internal aplikasi.',
      },
    });
  } catch (err) {
    console.error('[GET /notifications]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat notifikasi.' });
  }
});

operationsRoutes.post('/notifications/:id/read', async (req, res) => {
  const id = Number(req.params.id);
  try {
    await pgDb.exec(`UPDATE notifications SET is_read = 1, read_at = ? WHERE id = ? AND user_id = ?`, [
      nowSqlTimestamp(),
      id,
      req.authUser!.id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /notifications/:id/read]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menandai notifikasi.' });
  }
});

operationsRoutes.post('/notifications/read-all', async (req, res) => {
  try {
    await pgDb.exec(`UPDATE notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND is_read = 0`, [
      nowSqlTimestamp(),
      req.authUser!.id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /notifications/read-all]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menandai semua notifikasi.' });
  }
});

operationsRoutes.put('/notifications/preferences', async (req, res) => {
  const parsed = z
    .object({
      in_app_enabled: z.boolean(),
      email_adapter_enabled: z.boolean().default(false),
      sms_adapter_enabled: z.boolean().default(false),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Preferensi notifikasi tidak valid.' });
    return;
  }
  try {
    const ts = nowSqlTimestamp();
    await pgDb.exec(
      `INSERT INTO notification_preferences (user_id, in_app_enabled, email_adapter_enabled, sms_adapter_enabled, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         in_app_enabled = EXCLUDED.in_app_enabled,
         email_adapter_enabled = EXCLUDED.email_adapter_enabled,
         sms_adapter_enabled = EXCLUDED.sms_adapter_enabled,
         updated_at = EXCLUDED.updated_at`,
      [
        req.authUser!.id,
        parsed.data.in_app_enabled ? 1 : 0,
        parsed.data.email_adapter_enabled ? 1 : 0,
        parsed.data.sms_adapter_enabled ? 1 : 0,
        ts,
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('[PUT /notifications/preferences]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal menyimpan preferensi notifikasi.' });
  }
});
