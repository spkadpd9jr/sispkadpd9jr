import { Router } from 'express';
import fs from 'node:fs';
import { ensureSeedData, getUploadDir, pgDb } from '../pgDb';
import { resolveSafeUploadPath } from '../security';
import {
  buildPublicMediaUrl,
  computeLedgerSummary,
  isAllowedPublicContentImageMime,
} from '../domainLogic';
import { MAX_GALLERY_VISIBLE, type PortalVisualConfig } from '../../shared/portalVisual';

export const publicRoutes = Router();

publicRoutes.get('/bootstrap', async (_req, res) => {
  try {
    await ensureSeedData();
    const configs = await pgDb.queryAll<{ key: string; value_json: string }>(
      `SELECT key, value_json FROM system_configs WHERE key IN ('organization_profile', 'roadmap_status', 'privacy_retention_policy', 'portal_visual_config')`
    );

    const configMap: Record<string, unknown> = {};
    for (const row of configs) {
      configMap[row.key] = JSON.parse(row.value_json);
    }

    const activePeriod = await pgDb.queryOne(
      `SELECT id, name, start_date, end_date, status, notes, is_placeholder, COALESCE(unit_id, 1) AS unit_id
       FROM leadership_periods
       WHERE status = 'aktif'
       ORDER BY CASE WHEN COALESCE(unit_id, 1) = 1 THEN 0 ELSE 1 END, id DESC
       LIMIT 1`
    );

    const units = await pgDb.queryAll(
      `SELECT id, code, name, unit_type, parent_unit_id, status, is_dummy, address_placeholder, contact_placeholder, description
       FROM organizational_units
       WHERE is_public_visible = 1
       ORDER BY CASE WHEN unit_type = 'DPD' THEN 0 ELSE 1 END, id ASC`
    );

    const rawStructure = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT a.id, a.position_title, a.position_group, a.is_dummy, a.status,
              m.public_display_name, m.full_name, m.public_bio,
              COALESCE(m.avatar_data_url, u.avatar_data_url) AS avatar_data_url,
              ou.id AS unit_id, ou.name AS unit_name, ou.unit_type,
              lp.name AS period_name
       FROM appointments a
       JOIN members m ON m.id = a.member_id
       LEFT JOIN users u ON u.member_id = m.id
       JOIN organizational_units ou ON ou.id = a.unit_id
       JOIN leadership_periods lp ON lp.id = a.period_id
       WHERE a.is_public_visible = 1 AND a.status = 'aktif' AND ou.is_public_visible = 1
       ORDER BY ou.unit_type ASC, a.id ASC`
    );
    const publicStructure = rawStructure.map((r) => ({
      id: Number(r.id),
      positionTitle: r.position_title,
      positionGroup: r.position_group,
      displayName: r.public_display_name || r.full_name,
      unitId: Number(r.unit_id),
      unitName: r.unit_name,
      unitType: r.unit_type,
      periodName: r.period_name,
      isDummy: Number(r.is_dummy) === 1,
      avatarDataUrl: (r.avatar_data_url as string | null) || null,
    }));

    const publicMembers = await pgDb.queryAll(
      `SELECT m.id, m.internal_code, m.official_number_placeholder,
              COALESCE(m.public_display_name, m.full_name) AS display_name,
              m.public_bio, m.membership_status, m.is_dummy,
              ou.name AS unit_name, ou.unit_type
       FROM members m
       JOIN organizational_units ou ON ou.id = m.unit_id
       WHERE m.is_public_profile = 1 AND m.membership_status = 'aktif'
       ORDER BY m.id DESC
       LIMIT 50`
    );

    const [dpcCountRow, memberCountRow, activityCountRow, publicationCountRow] = await Promise.all([
      pgDb.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM organizational_units WHERE unit_type = 'DPC' AND is_public_visible = 1`
      ),
      pgDb.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM members WHERE membership_status = 'aktif'`
      ),
      pgDb.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM contents WHERE status = 'terbit' AND visibility = 'publik' AND content_type = 'kegiatan'`
      ),
      pgDb.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM contents WHERE status = 'terbit' AND visibility = 'publik'`
      ),
    ]);

    const rawVisual = (configMap.portal_visual_config || {}) as PortalVisualConfig;
    const portalVisual: PortalVisualConfig = {
      hero: rawVisual.hero || {},
      dpcOverrides: rawVisual.dpcOverrides || {},
      gallery: Array.isArray(rawVisual.gallery)
        ? rawVisual.gallery.slice(0, MAX_GALLERY_VISIBLE)
        : [],
    };

    res.json({
      organization: configMap.organization_profile || { officialName: 'DPD 9 JEMBER' },
      privacyPolicy: configMap.privacy_retention_policy || null,
      roadmap: configMap.roadmap_status || null,
      activePeriod: activePeriod || null,
      units,
      publicStructure,
      publicMembers,
      portalVisual,
      stats: {
        dpcCount: Number(dpcCountRow?.cnt ?? 0),
        memberCount: Number(memberCountRow?.cnt ?? 0),
        activityCount: Number(activityCountRow?.cnt ?? 0),
        publicationCount: Number(publicationCountRow?.cnt ?? 0),
      },
    });
  } catch (err) {
    console.error('[public/bootstrap]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat data portal publik.' });
  }
});

publicRoutes.get('/contents', async (req, res) => {
  try {
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const where: string[] = [`c.status = 'terbit'`, `c.visibility = 'publik'`];
    const params: unknown[] = [];

    if (type && ['berita', 'publikasi', 'kegiatan'].includes(type)) {
      where.push(`c.content_type = ?`);
      params.push(type);
    }
    if (unitId && Number.isFinite(unitId)) {
      where.push(`c.unit_id = ?`);
      params.push(unitId);
    }
    if (q) {
      where.push(`(c.title ILIKE ? OR c.summary ILIKE ? OR c.category ILIKE ?)`);
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }

    const whereSql = where.join(' AND ');
    const rawItems = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT c.id, c.content_type, c.title, c.slug, c.summary, c.category,
              c.published_at, c.event_start_at, c.event_end_at, c.event_location, c.is_dummy,
              c.attachment_id, a.mime_type AS attachment_mime,
              ou.id AS unit_id, ou.name AS unit_name, ou.unit_type
       FROM contents c
       JOIN organizational_units ou ON ou.id = c.unit_id
       LEFT JOIN attachments a ON a.id = c.attachment_id
       WHERE ${whereSql}
       ORDER BY COALESCE(c.published_at, c.created_at) DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    const items = rawItems.map((row) => ({
      ...row,
      photo_url: buildPublicMediaUrl(
        row.attachment_id ? Number(row.attachment_id) : null,
        (row.attachment_mime as string | null) ?? null
      ),
    }));

    const totalRow = await pgDb.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM contents c WHERE ${whereSql}`,
      params
    );

    res.json({ items, total: Number(totalRow?.cnt ?? 0) });
  } catch (err) {
    console.error('[public/contents]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar publikasi.' });
  }
});

publicRoutes.get('/contents/:slug', async (req, res) => {
  try {
    const row = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT c.id, c.content_type, c.title, c.slug, c.summary, c.body, c.category,
              c.published_at, c.event_start_at, c.event_end_at, c.event_location, c.is_dummy,
              c.attachment_id, a.mime_type AS attachment_mime,
              ou.id AS unit_id, ou.name AS unit_name, ou.unit_type,
              lp.name AS period_name
       FROM contents c
       JOIN organizational_units ou ON ou.id = c.unit_id
       LEFT JOIN leadership_periods lp ON lp.id = c.period_id
       LEFT JOIN attachments a ON a.id = c.attachment_id
       WHERE c.slug = ? AND c.status = 'terbit' AND c.visibility = 'publik'`,
      [req.params.slug]
    );

    if (!row) {
      res.status(404).json({ error: 'Publikasi atau kegiatan tidak ditemukan.' });
      return;
    }

    res.json({
      item: {
        ...row,
        photo_url: buildPublicMediaUrl(
          row.attachment_id ? Number(row.attachment_id) : null,
          (row.attachment_mime as string | null) ?? null
        ),
      },
    });
  } catch (err) {
    console.error('[public/contents/:slug]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat detail publikasi.' });
  }
});

publicRoutes.get('/media/:attachmentId', async (req, res) => {
  const attachmentId = Number(req.params.attachmentId);
  if (!Number.isFinite(attachmentId) || attachmentId <= 0) {
    res.status(404).json({ error: 'Media tidak ditemukan.' });
    return;
  }

  try {
    const media = await pgDb.queryOne<{
      id: number;
      storage_key: string;
      mime_type: string;
      original_name: string;
      content_base64: string | null;
    }>(
      `SELECT a.id, a.storage_key, a.mime_type, a.original_name, a.content_base64
       FROM attachments a
       JOIN contents c ON c.attachment_id = a.id
       WHERE a.id = ? AND c.status = 'terbit' AND c.visibility = 'publik'
       LIMIT 1`,
      [attachmentId]
    );

    if (!media || !isAllowedPublicContentImageMime(media.mime_type)) {
      res.status(404).json({ error: 'Foto publikasi tidak tersedia.' });
      return;
    }

    res.setHeader('Content-Type', media.mime_type);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (media.content_base64) {
      const buf = Buffer.from(media.content_base64, 'base64');
      res.setHeader('Content-Length', String(buf.length));
      res.end(buf);
      return;
    }

    const targetPath = resolveSafeUploadPath(getUploadDir(), media.storage_key);
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Berkas foto tidak ditemukan.' });
      return;
    }

    fs.createReadStream(targetPath).pipe(res);
  } catch (err) {
    console.error('[public/media]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat media.' });
  }
});

publicRoutes.get('/finance-summary', async (req, res) => {
  try {
    const unitId = req.query.unitId ? Number(req.query.unitId) : null;
    const month = req.query.month ? Number(req.query.month) : null;
    const year = req.query.year ? Number(req.query.year) : null;

    const where: string[] = [`ft.approval_status = 'disetujui_publik'`];
    const params: unknown[] = [];

    if (unitId && Number.isFinite(unitId)) {
      where.push(`ft.unit_id = ?`);
      params.push(unitId);
    }
    if (year && Number.isFinite(year)) {
      where.push(`SUBSTRING(ft.tx_date, 1, 4) = ?`);
      params.push(String(year));
    }
    if (month && Number.isFinite(month) && month >= 1 && month <= 12) {
      where.push(`SUBSTRING(ft.tx_date, 6, 2) = ?`);
      params.push(String(month).padStart(2, '0'));
    }

    const rows = await pgDb.queryAll<{
      id: number;
      tx_type: 'pemasukan' | 'pengeluaran';
      amount: string | number;
      tx_date: string;
      is_dummy: number;
      category_name: string;
      unit_id: number;
      unit_name: string;
      unit_type: string;
    }>(
      `SELECT ft.id, ft.tx_type, ft.amount, ft.tx_date, ft.is_dummy,
              fc.name AS category_name,
              ou.id AS unit_id, ou.name AS unit_name, ou.unit_type
       FROM financial_transactions ft
       JOIN financial_categories fc ON fc.id = ft.category_id
       JOIN organizational_units ou ON ou.id = ft.unit_id
       WHERE ${where.join(' AND ')}
       ORDER BY ft.tx_date DESC, ft.id DESC
       LIMIT 200`,
      params
    );

    const summary = computeLedgerSummary(
      rows.map((r) => ({ txType: r.tx_type, amount: Number(r.amount) })),
      0
    );

    const byCategoryMap = new Map<string, { categoryName: string; txType: string; total: number; isDummy: boolean }>();
    for (const r of rows) {
      const amt = Number(r.amount);
      const isDummy = Number(r.is_dummy) === 1;
      const key = `${r.tx_type}::${r.category_name}`;
      const prev = byCategoryMap.get(key);
      if (prev) {
        prev.total += amt;
        prev.isDummy = prev.isDummy || isDummy;
      } else {
        byCategoryMap.set(key, {
          categoryName: r.category_name,
          txType: r.tx_type,
          total: amt,
          isDummy,
        });
      }
    }

    res.json({
      summary,
      byCategory: Array.from(byCategoryMap.values()),
      hasDummyData: rows.some((r) => Number(r.is_dummy) === 1),
      notice: 'Hanya menampilkan ringkasan transaksi yang telah disetujui untuk publik. Bukti transaksi, nomor rekening, dan rincian sensitif tetap terlindungi di sistem internal.',
    });
  } catch (err) {
    console.error('[public/finance-summary]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat ringkasan keuangan publik.' });
  }
});
