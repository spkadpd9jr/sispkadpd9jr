import { Router } from 'express';
import { z } from 'zod';
import { nowSqlTimestamp, pgDb, withTransaction, type DbExecutor } from '../pgDb';
import { requireAuth, requirePermission } from '../authMiddleware';
import {
  canAccessUnit,
  getAssignedUnitIds,
  hasGlobalDpdScope,
  hasPermission,
  isVoterGroupEligibleForScope,
  resolveSelectedVoterTargets,
} from '../domainLogic';
import { getMemberDisplayCode } from '../../shared/memberCode';
import { generateRandomToken, sha256Hex } from '../security';
import { writeAuditLog } from '../audit';
import type { ElectionVoterScope } from '../../shared/types';

export const governanceRoutes = Router();
governanceRoutes.use(requireAuth);

// ==========================================
// E-VOTING INTERNAL (ANGGOTA & PENGURUS)
// ==========================================

async function populateEligibleVotersForElection(
  db: DbExecutor,
  electionId: number,
  unitId: number | null,
  voterScope: ElectionVoterScope
): Promise<number> {
  const users = await db.queryAll<{
    id: number;
    primary_unit_id: number | null;
    role_codes: string | null;
  }>(
    `SELECT u.id, u.primary_unit_id,
            STRING_AGG(DISTINCT r.code, ',') AS role_codes
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE u.status = 'aktif'
     GROUP BY u.id, u.primary_unit_id`
  );

  let count = 0;
  for (const u of users) {
    if (unitId !== null && Number(u.primary_unit_id) !== unitId) {
      continue;
    }
    const codes = (u.role_codes || '').split(',').filter(Boolean);
    const isPengurus = codes.some((c) =>
      [
        'ketua_dpd',
        'wakil_ketua_dpd',
        'sekretaris_dpd',
        'bendahara_dpd',
        'pengurus_dpd',
        'ketua_dpc',
        'sekretaris_dpc',
        'bendahara_dpc',
        'pengurus_dpc',
      ].includes(c)
    );
    const isAnggota = codes.includes('anggota') || !isPengurus;
    const voterGroup: 'pengurus' | 'anggota' = isPengurus ? 'pengurus' : 'anggota';

    const matchesScope =
      isVoterGroupEligibleForScope(voterGroup, voterScope) ||
      (isAnggota && isVoterGroupEligibleForScope('anggota', voterScope)) ||
      (isPengurus && isVoterGroupEligibleForScope('pengurus', voterScope));

    if (!matchesScope) continue;
    const res = await db.exec(
      `INSERT INTO eligible_voters (election_id, user_id, voter_group) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
      [electionId, Number(u.id), voterGroup]
    );
    if (res.rowCount > 0) count++;
  }
  return count;
}

async function populateSelectedMembersForElection(
  db: DbExecutor,
  electionId: number
): Promise<{ addedVoters: number; missingAccountCount: number }> {
  const rows = await db.queryAll<{
    member_id: number;
    user_id: number | null;
    user_status: string | null;
    role_codes: string | null;
  }>(
    `SELECT esm.member_id, u.id AS user_id, u.status AS user_status,
            STRING_AGG(DISTINCT r.code, ',') AS role_codes
     FROM election_selected_members esm
     JOIN members m ON m.id = esm.member_id
     LEFT JOIN users u ON u.member_id = m.id
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     WHERE esm.election_id = ?
     GROUP BY esm.member_id, u.id, u.status`,
    [electionId]
  );

  const pengurusRoles = new Set([
    'ketua_dpd',
    'wakil_ketua_dpd',
    'sekretaris_dpd',
    'bendahara_dpd',
    'pengurus_dpd',
    'ketua_dpc',
    'sekretaris_dpc',
    'bendahara_dpc',
    'pengurus_dpc',
  ]);
  const resolution = resolveSelectedVoterTargets(
    rows.map((r) => Number(r.member_id)),
    rows.map((r) => {
      const codes = (r.role_codes || '').split(',').filter(Boolean);
      return {
        memberId: Number(r.member_id),
        userId: r.user_id != null ? Number(r.user_id) : null,
        userStatus: r.user_status,
        isPengurus: codes.some((c) => pengurusRoles.has(c)),
      };
    })
  );

  let addedVoters = 0;
  for (const target of resolution.eligibleUsers) {
    const res = await db.exec(
      `INSERT INTO eligible_voters (election_id, user_id, voter_group) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
      [electionId, target.userId, target.voterGroup]
    );
    if (res.rowCount > 0) addedVoters++;
  }

  return { addedVoters, missingAccountCount: resolution.missingAccountMemberIds.length };
}

governanceRoutes.get('/elections/member-candidates', requirePermission('elections:manage'), async (req, res) => {
  try {
    const where: string[] = [`m.membership_status != 'nonaktif'`];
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

    const rows = await pgDb.queryAll<{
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
       WHERE ${where.join(' AND ')}
       ORDER BY m.full_name ASC`,
      params
    );

    res.json({
      members: rows.map((m) => ({
        ...m,
        id: Number(m.id),
        unit_id: Number(m.unit_id),
        user_id: m.user_id != null ? Number(m.user_id) : null,
        nipp: getMemberDisplayCode({
          internal_code: m.internal_code,
          official_number_placeholder: m.official_number_placeholder,
        }),
      })),
    });
  } catch (err) {
    console.error('[GET /elections/member-candidates]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat kandidat pemilih.' });
  }
});

governanceRoutes.get('/elections', requirePermission('elections:view'), async (req, res) => {
  try {
    const rows = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT e.*, ou.name AS unit_name, lp.name AS period_name,
              (SELECT COUNT(*)::int FROM eligible_voters ev WHERE ev.election_id = e.id) AS eligible_count,
              (SELECT COUNT(*)::int FROM eligible_voters ev WHERE ev.election_id = e.id AND ev.has_voted = 1) AS voted_count,
              ev_me.has_voted AS my_has_voted,
              ev_me.voter_group AS my_voter_group
       FROM elections e
       LEFT JOIN organizational_units ou ON ou.id = e.unit_id
       LEFT JOIN leadership_periods lp ON lp.id = e.period_id
       LEFT JOIN eligible_voters ev_me ON ev_me.election_id = e.id AND ev_me.user_id = ?
       ORDER BY e.id DESC`,
      [req.authUser!.id]
    );

    const options = await pgDb.queryAll<Record<string, unknown>>(
      `SELECT * FROM election_options ORDER BY sort_order ASC, id ASC`
    );

    const selectedRows = await pgDb.queryAll<{
      election_id: number;
      member_id: number;
      full_name: string;
      internal_code: string;
      official_number_placeholder: string | null;
    }>(
      `SELECT esm.election_id, m.id AS member_id, m.full_name, m.internal_code, m.official_number_placeholder
       FROM election_selected_members esm
       JOIN members m ON m.id = esm.member_id
       ORDER BY m.full_name ASC`
    );

    const canManage = hasPermission(req.accessCtx!, 'elections:manage');
    const canSeeResultsPerm = hasPermission(req.accessCtx!, 'elections:results');

    const enriched = await Promise.all(
      rows.map(async (e) => {
        const eid = Number(e.id);
        const electionOpts = options.filter((o) => Number(o.election_id) === eid);
        const selectedMembers = selectedRows
          .filter((s) => Number(s.election_id) === eid)
          .map((s) => ({
            member_id: Number(s.member_id),
            full_name: s.full_name,
            nipp: getMemberDisplayCode({
              internal_code: s.internal_code,
              official_number_placeholder: s.official_number_placeholder,
            }),
          }));
        const isClosed = e.status === 'ditutup';
        const isVoter = e.my_has_voted !== null && e.my_has_voted !== undefined;
        const visibility = String(e.results_visibility);

        const canViewResults =
          canManage ||
          (Number(e.results_published) === 1 &&
            ((visibility === 'internal_all_after_close' && isClosed) ||
              (visibility === 'voters_after_close' && isClosed && isVoter) ||
              (visibility === 'panitia_only' && canSeeResultsPerm)));

        let tally: Array<{ option_id: number; label: string; votes: number }> | null = null;
        if (canViewResults) {
          const counts = await pgDb.queryAll<{ option_id: number; label: string; votes: string | number }>(
            `SELECT eo.id AS option_id, eo.label, COUNT(b.id)::int AS votes
             FROM election_options eo
             LEFT JOIN ballots b ON b.option_id = eo.id
             WHERE eo.election_id = ?
             GROUP BY eo.id, eo.label, eo.sort_order
             ORDER BY eo.sort_order ASC, eo.id ASC`,
            [eid]
          );
          tally = counts.map((c) => ({
            option_id: Number(c.option_id),
            label: c.label,
            votes: Number(c.votes),
          }));
        }

        return {
          ...e,
          eligible_count: Number(e.eligible_count ?? 0),
          voted_count: Number(e.voted_count ?? 0),
          voter_selection_mode: e.voter_selection_mode || 'semua',
          selected_members: selectedMembers,
          options: electionOpts,
          isEligibleVoter: isVoter,
          hasVoted: Number(e.my_has_voted) === 1,
          canViewResults,
          tally,
        };
      })
    );

    res.json({ elections: enriched });
  } catch (err) {
    console.error('[GET /elections]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memuat daftar pemilihan.' });
  }
});

const createElectionSchema = z.object({
  title: z.string().trim().min(4).max(160),
  description: z.string().trim().min(8).max(1000),
  purpose: z.string().trim().min(4).max(300),
  unit_id: z.number().int().positive().nullable().optional(),
  period_id: z.number().int().positive().nullable().optional(),
  voter_scope: z.enum(['anggota', 'pengurus', 'anggota_dan_pengurus']),
  voter_selection_mode: z.enum(['semua', 'anggota_terpilih']).default('semua'),
  selected_member_ids: z.array(z.number().int().positive()).optional(),
  results_visibility: z.enum(['panitia_only', 'voters_after_close', 'internal_all_after_close']).default('voters_after_close'),
  opens_at: z.string().nullable().optional(),
  closes_at: z.string().nullable().optional(),
  options: z.array(z.object({ label: z.string().trim().min(1).max(120), description: z.string().trim().max(300).optional() })).min(2),
  eligible_user_ids: z.array(z.number().int().positive()).optional(),
});

governanceRoutes.post('/elections', requirePermission('elections:manage'), async (req, res) => {
  const parsed = createElectionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Konfigurasi pemilihan tidak valid.' });
    return;
  }
  const d = parsed.data;
  if (d.unit_id && !canAccessUnit(req.accessCtx!, d.unit_id)) {
    res.status(403).json({ error: 'Tidak berhak membuat pemilihan untuk unit tersebut.' });
    return;
  }

  const uniqueMemberIds = Array.from(new Set(d.selected_member_ids || []));
  if (d.voter_selection_mode === 'anggota_terpilih' && uniqueMemberIds.length === 0) {
    res.status(400).json({
      error: 'Pilih minimal satu anggota terdaftar jika menggunakan mode pemilih anggota tertentu.',
    });
    return;
  }

  try {
    const result = await withTransaction(async (tx) => {
      const electionId = await tx.insertReturningId(
        `INSERT INTO elections
         (title, description, purpose, unit_id, period_id, voter_scope, voter_selection_mode, status, opens_at, closes_at, results_visibility, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'belum_dibuka', ?, ?, ?, ?)`,
        [
          d.title,
          d.description,
          d.purpose,
          d.unit_id ?? null,
          d.period_id ?? 1,
          d.voter_scope,
          d.voter_selection_mode,
          d.opens_at || null,
          d.closes_at || null,
          d.results_visibility,
          req.authUser!.id,
        ]
      );

      for (let idx = 0; idx < d.options.length; idx++) {
        const opt = d.options[idx];
        await tx.exec(
          `INSERT INTO election_options (election_id, label, description, sort_order) VALUES (?, ?, ?, ?)`,
          [electionId, opt.label, opt.description || null, idx + 1]
        );
      }

      let addedVoters = 0;
      let missingAccountCount = 0;
      if (d.voter_selection_mode === 'anggota_terpilih') {
        for (const mId of uniqueMemberIds) {
          await tx.exec(
            `INSERT INTO election_selected_members (election_id, member_id) VALUES (?, ?) ON CONFLICT DO NOTHING`,
            [electionId, mId]
          );
        }
        const syncRes = await populateSelectedMembersForElection(tx, electionId);
        addedVoters = syncRes.addedVoters;
        missingAccountCount = syncRes.missingAccountCount;
      } else if (d.eligible_user_ids && d.eligible_user_ids.length > 0) {
        for (const uid of d.eligible_user_ids) {
          const resV = await tx.exec(
            `INSERT INTO eligible_voters (election_id, user_id, voter_group) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
            [electionId, uid, d.voter_scope === 'pengurus' ? 'pengurus' : 'anggota']
          );
          if (resV.rowCount > 0) addedVoters++;
        }
      } else {
        addedVoters = await populateEligibleVotersForElection(tx, electionId, d.unit_id ?? null, d.voter_scope);
      }

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'BUAT_PEMILIHAN',
        entityType: 'elections',
        entityId: electionId,
        unitId: d.unit_id ?? 1,
        outcome: 'berhasil',
        summary: `Pemilihan "${d.title}" dibuat (mode: ${d.voter_selection_mode}, cakupan: ${d.voter_scope}, pemilih terdaftar: ${addedVoters}).`,
      });

      return { electionId, addedVoters, missingAccountCount };
    });

    res.status(201).json(result);
  } catch (err) {
    console.error('[POST /elections]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal membuat pemilihan baru.' });
  }
});

governanceRoutes.patch('/elections/:id/status', requirePermission('elections:manage'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z
    .object({
      status: z.enum(['belum_dibuka', 'aktif', 'ditutup', 'dibatalkan']),
      results_published: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Status pemilihan tidak valid.' });
    return;
  }

  try {
    const election = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM elections WHERE id = ?`,
      [id]
    );
    if (!election) {
      res.status(404).json({ error: 'Pemilihan tidak ditemukan.' });
      return;
    }
    if (election.unit_id && !canAccessUnit(req.accessCtx!, Number(election.unit_id))) {
      res.status(403).json({ error: 'Tidak berhak mengelola pemilihan unit lain.' });
      return;
    }

    const d = parsed.data;
    await withTransaction(async (tx) => {
      if (d.status === 'aktif') {
        if (election.voter_selection_mode === 'anggota_terpilih') {
          await populateSelectedMembersForElection(tx, id);
        } else {
          await populateEligibleVotersForElection(
            tx,
            id,
            election.unit_id ? Number(election.unit_id) : null,
            election.voter_scope as ElectionVoterScope
          );
        }
      }

      await tx.exec(
        `UPDATE elections
         SET status = ?,
             results_published = COALESCE(?, results_published),
             updated_at = ?
         WHERE id = ?`,
        [
          d.status,
          d.results_published !== undefined ? (d.results_published ? 1 : 0) : null,
          nowSqlTimestamp(),
          id,
        ]
      );

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'UBAH_STATUS_PEMILIHAN',
        entityType: 'elections',
        entityId: id,
        unitId: election.unit_id ? Number(election.unit_id) : 1,
        outcome: 'berhasil',
        summary: `Status pemilihan "${String(election.title)}" diubah ke "${d.status}"${d.results_published ? ' dan hasil dipublikasikan' : ''}.`,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[PATCH /elections/:id/status]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Gagal memperbarui status pemilihan.' });
  }
});

governanceRoutes.post('/elections/:id/vote', requirePermission('elections:vote'), async (req, res) => {
  const electionId = Number(req.params.id);
  const parsed = z.object({ optionId: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilihan suara wajib dipilih.' });
    return;
  }

  try {
    const election = await pgDb.queryOne<Record<string, unknown>>(
      `SELECT * FROM elections WHERE id = ?`,
      [electionId]
    );
    if (!election) {
      res.status(404).json({ error: 'Pemilihan tidak ditemukan.' });
      return;
    }
    if (election.status !== 'aktif') {
      res.status(400).json({ error: 'Pemilihan belum dibuka atau sudah ditutup.' });
      return;
    }

    const option = await pgDb.queryOne<{ id: number }>(
      `SELECT id FROM election_options WHERE id = ? AND election_id = ?`,
      [parsed.data.optionId, electionId]
    );
    if (!option) {
      res.status(400).json({ error: 'Pilihan tidak valid untuk pemilihan ini.' });
      return;
    }

    const receiptHash = await withTransaction(async (tx) => {
      const voter = await tx.queryOne<{ id: number; has_voted: number }>(
        `SELECT id, has_voted FROM eligible_voters WHERE election_id = ? AND user_id = ?`,
        [electionId, req.authUser!.id]
      );

      if (!voter) {
        throw new Error('NOT_ELIGIBLE');
      }
      if (Number(voter.has_voted) === 1) {
        throw new Error('ALREADY_VOTED');
      }

      const updateRes = await tx.exec(
        `UPDATE eligible_voters
         SET has_voted = 1, voted_at = ?
         WHERE id = ? AND has_voted = 0`,
        [nowSqlTimestamp(), Number(voter.id)]
      );

      if (updateRes.rowCount !== 1) {
        throw new Error('ALREADY_VOTED');
      }

      const receipt = sha256Hex(`${electionId}:${generateRandomToken(16)}`);
      await tx.exec(
        `INSERT INTO ballots (election_id, option_id, receipt_hash) VALUES (?, ?, ?)`,
        [electionId, parsed.data.optionId, receipt]
      );

      await writeAuditLog(tx, {
        actorUserId: req.authUser!.id,
        actorLabel: req.authUser!.username,
        action: 'BERIKAN_SUARA',
        entityType: 'elections',
        entityId: electionId,
        outcome: 'berhasil',
        summary: `Partisipasi suara tercatat untuk pemilihan #${electionId} (pilihan suara dirahasiakan).`,
      });

      return receipt;
    });

    res.status(201).json({
      ok: true,
      receiptCode: receiptHash.slice(0, 12).toUpperCase(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_ELIGIBLE') {
      res.status(403).json({ error: 'Akun Anda tidak termasuk daftar pemilih yang memenuhi syarat pada pemilihan ini.' });
      return;
    }
    if (msg === 'ALREADY_VOTED') {
      res.status(409).json({ error: 'Suara Anda sudah tercatat sebelumnya. Satu pemilih hanya dapat memilih satu kali.' });
      return;
    }
    console.error('[POST /elections/:id/vote]', msg);
    res.status(500).json({ error: 'Gagal memproses suara.' });
  }
});
