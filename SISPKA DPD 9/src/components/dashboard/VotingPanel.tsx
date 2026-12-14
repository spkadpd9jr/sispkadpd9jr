import React, { useEffect, useState } from 'react';
import { Check, Plus, Search, Users, Vote } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { statusLabel } from '../../lib/format';
import type { AuthUser, ElectionVoterSelectionMode, OrganizationalUnit } from '../../shared/types';

interface MemberCandidate {
  id: number;
  full_name: string;
  nipp: string;
  unit_id: number;
  unit_name: string;
  membership_status: string;
  user_id: number | null;
  username: string | null;
  user_status: string | null;
}

interface ElectionRow {
  id: number;
  title: string;
  description: string;
  purpose: string;
  unit_name: string | null;
  voter_scope: 'anggota' | 'pengurus' | 'anggota_dan_pengurus';
  voter_selection_mode?: ElectionVoterSelectionMode;
  selected_members?: Array<{ member_id: number; full_name: string; nipp: string }>;
  status: 'belum_dibuka' | 'aktif' | 'ditutup' | 'dibatalkan';
  results_visibility: string;
  results_published: number;
  eligible_count: number;
  voted_count: number;
  isEligibleVoter: boolean;
  hasVoted: boolean;
  canViewResults: boolean;
  options: Array<{ id: number; label: string; description: string | null }>;
  tally: Array<{ option_id: number; label: string; votes: number }> | null;
}

interface Props {
  user: AuthUser;
}

export function VotingPanel({ user }: Props) {
  const [elections, setElections] = useState<ElectionRow[]>([]);
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [memberCandidates, setMemberCandidates] = useState<MemberCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<number, number>>({});
  const [receiptCodes, setReceiptCodes] = useState<Record<number, string>>({});

  // Form state
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [description, setDescription] = useState('');
  const [unitId, setUnitId] = useState<string>('');
  const [voterScope, setVoterScope] = useState<'anggota' | 'pengurus' | 'anggota_dan_pengurus'>('anggota_dan_pengurus');
  const [voterSelectionMode, setVoterSelectionMode] = useState<ElectionVoterSelectionMode>('semua');
  const [selectedMemberIds, setSelectedMemberIds] = useState<number[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [resultsVisibility, setResultsVisibility] = useState<'panitia_only' | 'voters_after_close' | 'internal_all_after_close'>('voters_after_close');
  const [optionsText, setOptionsText] = useState('Setuju\nTidak Setuju\nAbstain');

  const canManage = user.permissions.includes('elections:manage');
  const canVote = user.permissions.includes('elections:vote');

  async function loadAll() {
    setLoading(true);
    try {
      const [eRes, uRes, cRes] = await Promise.all([
        apiRequest<{ elections: ElectionRow[] }>('/api/internal/elections'),
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
        canManage
          ? apiRequest<{ members: MemberCandidate[] }>('/api/internal/elections/member-candidates')
          : Promise.resolve({ members: [] }),
      ]);
      setElections(eRes.elections);
      setUnits(uRes.units);
      setMemberCandidates(cRes.members);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat e-voting.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const filteredCandidates = memberCandidates.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    const matchesUnit = !unitId || m.unit_id === Number(unitId);
    if (!matchesUnit) return false;
    if (!q) return true;
    return (
      m.nipp.toLowerCase().includes(q) ||
      m.full_name.toLowerCase().includes(q) ||
      m.unit_name.toLowerCase().includes(q)
    );
  });

  function toggleMemberSelection(id: number) {
    setSelectedMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function selectAllFiltered() {
    const ids = filteredCandidates.map((m) => m.id);
    setSelectedMemberIds((prev) => Array.from(new Set([...prev, ...ids])));
  }

  async function handleCreateElection(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const options = optionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((label) => ({ label }));
    if (options.length < 2) {
      setFeedback({ type: 'err', msg: 'Sediakan minimal 2 pilihan suara (satu pilihan per baris).' });
      return;
    }
    if (voterSelectionMode === 'anggota_terpilih' && selectedMemberIds.length === 0) {
      setFeedback({
        type: 'err',
        msg: 'Pilih minimal satu anggota terdaftar berdasarkan NIPP untuk mode Pemilih Anggota Tertentu.',
      });
      return;
    }

    try {
      const res = await apiRequest<{ electionId: number; addedVoters: number; missingAccountCount?: number }>(
        '/api/internal/elections',
        {
          method: 'POST',
          body: {
            title,
            purpose,
            description,
            unit_id: unitId ? Number(unitId) : null,
            voter_scope: voterScope,
            voter_selection_mode: voterSelectionMode,
            selected_member_ids: voterSelectionMode === 'anggota_terpilih' ? selectedMemberIds : undefined,
            results_visibility: resultsVisibility,
            options,
          },
        }
      );
      setTitle('');
      setPurpose('');
      setDescription('');
      setVoterSelectionMode('semua');
      setSelectedMemberIds([]);
      setMemberSearch('');
      setShowCreate(false);
      const missingNote =
        res.missingAccountCount && res.missingAccountCount > 0
          ? ` (${res.missingAccountCount} anggota terpilih belum memiliki akun login aktif — hak pilih akan disinkronkan saat akun dibuat/dibuka)`
          : '';
      setFeedback({
        type: 'ok',
        msg: `Pemilihan dibuat (${res.addedVoters} pemilih memenuhi syarat tercatat${missingNote}). Buka pemilihan agar pemilih dapat memberikan suara.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal membuat pemilihan.' });
    }
  }

  async function handleStatusChange(
    id: number,
    status: 'belum_dibuka' | 'aktif' | 'ditutup' | 'dibatalkan',
    publishResults?: boolean
  ) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/elections/${id}/status`, {
        method: 'PATCH',
        body: { status, results_published: publishResults },
      });
      setFeedback({ type: 'ok', msg: 'Status pemilihan diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengubah status pemilihan.' });
    }
  }

  async function handleCastVote(electionId: number) {
    const optionId = selectedOptions[electionId];
    if (!optionId) {
      setFeedback({ type: 'err', msg: 'Pilih salah satu opsi sebelum mengirim suara.' });
      return;
    }
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; receiptCode: string }>(`/api/internal/elections/${electionId}/vote`, {
        method: 'POST',
        body: { optionId },
      });
      setReceiptCodes((prev) => ({ ...prev, [electionId]: res.receiptCode }));
      setFeedback({
        type: 'ok',
        msg: `Suara Anda berhasil direkam secara terpisah dari identitas. Kode tanda terima: ${res.receiptCode}`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengirim suara.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">E-Voting Internal</h2>
          <p className="text-xs text-slate-600">
            Mendukung pemilihan cakupan anggota/pengurus maupun pemilih anggota tertentu berdasarkan NIPP. Satu pemilih satu suara dengan pemisahan identitas pemilih dari pilihan suara.
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
          >
            <Plus className="w-4 h-4" />
            {showCreate ? 'Tutup Form' : 'Buat Pemilihan Baru'}
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-md text-sm border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
          role="status"
        >
          {feedback.msg}
        </div>
      )}

      {showCreate && canManage && (
        <form onSubmit={handleCreateElection} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-semibold">Buat Pemilihan / Pemungutan Suara</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Judul Pemilihan</label>
              <input
                type="text"
                required
                minLength={4}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tujuan Pemilihan</label>
              <input
                type="text"
                required
                minLength={4}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Cakupan Pemilih</label>
              <select
                value={voterScope}
                onChange={(e) => setVoterScope(e.target.value as typeof voterScope)}
                disabled={voterSelectionMode === 'anggota_terpilih'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-100"
              >
                <option value="anggota_dan_pengurus">Anggota dan Pengurus</option>
                <option value="anggota">Khusus Anggota</option>
                <option value="pengurus">Khusus Pengurus</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Lingkup Unit</label>
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value="">Seluruh DPD 9 JEMBER (Lintas Unit)</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Akses Hasil</label>
              <select
                value={resultsVisibility}
                onChange={(e) => setResultsVisibility(e.target.value as typeof resultsVisibility)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value="voters_after_close">Pemilih setelah ditutup &amp; dipublikasikan</option>
                <option value="internal_all_after_close">Seluruh akun internal setelah ditutup</option>
                <option value="panitia_only">Hanya panitia / pejabat berizin</option>
              </select>
            </div>
          </div>

          {/* Selective Voter Mode */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#182B59]" />
                Mode Penentuan Pemilih
              </span>
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="voterSelectionMode"
                    checked={voterSelectionMode === 'semua'}
                    onChange={() => setVoterSelectionMode('semua')}
                  />
                  <span>Semua Akun Sesuai Cakupan</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="voterSelectionMode"
                    checked={voterSelectionMode === 'anggota_terpilih'}
                    onChange={() => setVoterSelectionMode('anggota_terpilih')}
                  />
                  <span>Pilih Anggota Tertentu (Berdasarkan NIPP)</span>
                </label>
              </div>
            </div>

            {voterSelectionMode === 'anggota_terpilih' && (
              <div className="space-y-2.5 pt-1 border-t border-slate-200">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      aria-label="Cari anggota berdasarkan NIPP atau nama"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="Cari NIPP, nama anggota, atau unit..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className="font-mono font-medium text-[#182B59]">
                      {selectedMemberIds.length} dipilih
                    </span>
                    <button
                      type="button"
                      onClick={selectAllFiltered}
                      className="px-2.5 py-1 bg-white border border-slate-300 rounded hover:bg-slate-100"
                    >
                      Pilih Semua Terfilter
                    </button>
                    {selectedMemberIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedMemberIds([])}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded hover:bg-slate-100"
                      >
                        Kosongkan
                      </button>
                    )}
                  </div>
                </div>

                {filteredCandidates.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center bg-white border border-slate-200 rounded">
                    Tidak ada anggota terdaftar yang cocok dengan pencarian atau filter unit.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                    {filteredCandidates.map((m) => {
                      const checked = selectedMemberIds.includes(m.id);
                      const hasActiveAccount = Boolean(m.user_id && m.user_status === 'aktif');
                      return (
                        <label
                          key={m.id}
                          className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer ${
                            checked ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMemberSelection(m.id)}
                            />
                            <span className="font-mono font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                              {m.nipp}
                            </span>
                            <span className="font-medium text-slate-900 truncate">{m.full_name}</span>
                            <span className="text-slate-500 truncate">· {m.unit_name}</span>
                          </div>
                          <span
                            className={`shrink-0 text-[11px] ${
                              hasActiveAccount ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {hasActiveAccount ? `Akun: ${m.username}` : 'Belum ada akun login'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Keterangan / Tata Cara</label>
            <textarea
              rows={2}
              required
              minLength={8}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Daftar Pilihan / Kandidat (Satu per Baris)</label>
            <textarea
              rows={4}
              required
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>

          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
          >
            Simpan Pemilihan (Belum Dibuka)
          </button>
        </form>
      )}

      {loading ? (
        <div className="h-32 bg-slate-200/70 animate-pulse rounded-lg" />
      ) : elections.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
          Belum ada agenda e-voting yang dibuat.
        </div>
      ) : (
        <div className="space-y-4">
          {elections.map((el) => (
            <div key={el.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-500">
                    Cakupan:{' '}
                    {el.voter_selection_mode === 'anggota_terpilih'
                      ? `Anggota Terpilih (${el.selected_members?.length ?? 0} NIPP)`
                      : el.voter_scope.replace(/_/g, ' ')}{' '}
                    · {el.unit_name || 'Seluruh DPD'} · Status:{' '}
                    <strong className="text-slate-800">{statusLabel(el.status)}</strong>
                  </p>
                  <h3 className="text-base font-semibold text-slate-900">{el.title}</h3>
                  <p className="text-xs text-slate-600">{el.description}</p>
                  {el.voter_selection_mode === 'anggota_terpilih' && el.selected_members && el.selected_members.length > 0 && (
                    <p className="text-xs text-slate-600">
                      Pemilih terdaftar (NIPP):{' '}
                      <span className="font-mono">
                        {el.selected_members.map((s) => `${s.nipp} (${s.full_name})`).join(', ')}
                      </span>
                    </p>
                  )}
                  <p className="text-xs font-mono text-slate-500 tabular-nums">
                    Partisipasi: {el.voted_count} / {el.eligible_count} pemilih sah
                  </p>
                </div>

                {canManage && (
                  <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                    {el.status === 'belum_dibuka' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(el.id, 'aktif')}
                        className="px-3 py-1.5 bg-emerald-700 text-white rounded hover:bg-emerald-800"
                      >
                        Buka Voting
                      </button>
                    )}
                    {el.status === 'aktif' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(el.id, 'ditutup', true)}
                        className="px-3 py-1.5 bg-slate-900 text-white rounded hover:bg-slate-800"
                      >
                        Tutup &amp; Publikasikan Hasil
                      </button>
                    )}
                    {el.status !== 'ditutup' && el.status !== 'dibatalkan' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(el.id, 'dibatalkan')}
                        className="px-2.5 py-1.5 border border-slate-300 rounded hover:bg-slate-50"
                      >
                        Batalkan
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Voting interface for eligible active voters */}
              {el.status === 'aktif' && canVote && (
                <div className="space-y-3">
                  {!el.isEligibleVoter ? (
                    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-3">
                      Akun Anda tidak termasuk daftar pemilih yang memenuhi syarat untuk cakupan pemilihan ini.
                    </p>
                  ) : el.hasVoted ? (
                    <div className="flex items-center gap-2 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded p-3">
                      <Check className="w-4 h-4 shrink-0" />
                      <span>
                        Suara Anda sudah tercatat. Satu pemilih hanya dapat memberikan satu suara.
                        {receiptCodes[el.id] ? ` Kode bukti partisipasi: ${receiptCodes[el.id]}` : ''}
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-slate-700">Pilih Salah Satu Opsi:</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {el.options.map((opt) => (
                          <label
                            key={opt.id}
                            className={`flex items-start gap-2.5 p-3 border rounded-md cursor-pointer text-sm ${
                              selectedOptions[el.id] === opt.id
                                ? 'border-[#182B59] bg-blue-50/40'
                                : 'border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`election-${el.id}`}
                              checked={selectedOptions[el.id] === opt.id}
                              onChange={() => setSelectedOptions((prev) => ({ ...prev, [el.id]: opt.id }))}
                              className="mt-0.5"
                            />
                            <span>
                              <strong className="block text-slate-900">{opt.label}</strong>
                              {opt.description && <span className="text-xs text-slate-500">{opt.description}</span>}
                            </span>
                          </label>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCastVote(el.id)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                      >
                        <Vote className="w-4 h-4" />
                        Kirim Suara Sah
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Results tally when authorized */}
              {el.canViewResults && el.tally && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    Rekapitulasi Perolehan Suara (Anonimitas Pilihan Terjaga)
                  </p>
                  <div className="space-y-1.5">
                    {el.tally.map((t) => {
                      const pct = el.voted_count > 0 ? Math.round((t.votes / el.voted_count) * 100) : 0;
                      return (
                        <div key={t.option_id} className="text-xs space-y-1">
                          <div className="flex justify-between">
                            <span className="font-medium text-slate-800">{t.label}</span>
                            <span className="font-mono tabular-nums text-slate-600">
                              {t.votes} suara ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 bg-slate-200 rounded overflow-hidden">
                            <div className="h-full bg-[#182B59]" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
