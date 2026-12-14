import React, { useEffect, useState } from 'react';
import { Forward, Plus, Send } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatTanggalWaktu, statusLabel } from '../../lib/format';
import type { AuthUser, OrganizationalUnit } from '../../shared/types';

interface SubmissionRow {
  id: number;
  ticket_code: string;
  is_anonymous: number;
  submitter_username: string | null;
  submitter_contact_note: string | null;
  category: string;
  subject: string;
  message: string;
  target_unit_id: number | null;
  unit_name: string | null;
  unit_type?: string | null;
  status: string;
  assigned_to_user_id: number | null;
  assigned_to_username: string | null;
  can_manage_ticket?: boolean;
  can_handle_ticket?: boolean;
  created_at: string;
}

interface OfficerOption {
  id: number;
  username: string;
  role_summary?: string;
  unit_name?: string | null;
}

interface Props {
  user: AuthUser;
}

export function AspirationsPanel({ user }: Props) {
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [officers, setOfficers] = useState<OfficerOption[]>([]);
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [mode, setMode] = useState<'officer_inbox' | 'member_own'>('member_own');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [updates, setUpdates] = useState<
    Array<{ id: number; author_type: string; status_after: string; note: string; created_at: string }>
  >([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [showComposeForm, setShowComposeForm] = useState(false);

  // Officer action form
  const [handleStatus, setHandleStatus] = useState('ditinjau');
  const [handleNote, setHandleNote] = useState('');
  const [handleOfficerId, setHandleOfficerId] = useState<string>('');
  const [handleVisible, setHandleVisible] = useState(true);

  // Member submit form
  const [mAnon, setMAnon] = useState(true);
  const [mCat, setMCat] = useState<'aspirasi' | 'pengaduan' | 'saran_organisasi'>('aspirasi');
  const [mUnitId, setMUnitId] = useState<number>(user.primaryUnitId || 1);
  const [mSubj, setMSubj] = useState('');
  const [mMsg, setMMsg] = useState('');
  const [newTicket, setNewTicket] = useState<{ ticketCode: string; trackingCode: string } | null>(null);

  const canSubmit = user.permissions.includes('submissions:create');
  const isOfficer =
    user.permissions.includes('submissions:manage') || user.permissions.includes('submissions:view_assigned');

  async function loadAll() {
    try {
      const [sRes, uRes] = await Promise.all([
        apiRequest<{
          submissions: SubmissionRow[];
          officers?: OfficerOption[];
          mode: 'officer_inbox' | 'member_own';
        }>('/api/internal/submissions'),
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
      ]);
      setSubmissions(sRes.submissions);
      setOfficers(sRes.officers || []);
      setMode(sRes.mode);
      setUnits(uRes.units);
      if (!isOfficer) {
        setShowComposeForm(true);
      }
      return sRes.submissions;
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat aspirasi.' });
      return [];
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function openDetail(row: SubmissionRow) {
    setSelectedId(row.id);
    setHandleStatus(row.status);
    setHandleOfficerId(row.assigned_to_user_id ? String(row.assigned_to_user_id) : '');
    try {
      const res = await apiRequest<{ updates: typeof updates }>(`/api/internal/submissions/${row.id}/updates`);
      setUpdates(res.updates);
    } catch {
      setUpdates([]);
    }
  }

  async function handleUpdateTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/submissions/${selectedId}/handle`, {
        method: 'POST',
        body: {
          status: handleStatus,
          note: handleNote,
          assigned_to_user_id: handleOfficerId ? Number(handleOfficerId) : null,
          is_visible_to_reporter: handleVisible,
        },
      });
      setHandleNote('');
      setFeedback({
        type: 'ok',
        msg: handleOfficerId
          ? 'Tindak lanjut tersimpan dan tiket diteruskan ke pengurus terpilih.'
          : 'Tindak lanjut tiket tersimpan.',
      });
      const updatedRows = await loadAll();
      const row = updatedRows.find((s) => s.id === selectedId);
      if (row) await openDetail(row);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui tiket.' });
    }
  }

  async function handleMemberSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiRequest<{ ticketCode: string; trackingCode: string }>('/api/internal/submissions', {
        method: 'POST',
        body: {
          isAnonymous: mAnon,
          category: mCat,
          targetUnitId: mUnitId,
          subject: mSubj,
          message: mMsg,
        },
      });
      setNewTicket(res);
      setMSubj('');
      setMMsg('');
      setFeedback({ type: 'ok', msg: 'Aspirasi berhasil dikirim ke unit tujuan.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengirim aspirasi.' });
    }
  }

  const selected = submissions.find((s) => s.id === selectedId) || null;
  const canHandleSelected = Boolean(
    selected &&
      (selected.can_handle_ticket ??
        (user.permissions.includes('submissions:manage') || selected.assigned_to_user_id === user.id))
  );
  const canForwardSelected = Boolean(
    selected && (selected.can_manage_ticket ?? user.permissions.includes('submissions:manage'))
  );

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {mode === 'officer_inbox' ? 'Penanganan & Disposisi Aspirasi' : 'Aspirasi & Pengaduan Saya'}
          </h2>
          <p className="text-xs text-slate-600">
            Aspirasi yang masuk otomatis diteruskan ke Admin, Ketua, dan Sekretaris unit tujuan serta dapat diteruskan ke pengurus di bawahnya.
          </p>
        </div>

        {canSubmit && isOfficer && (
          <button
            type="button"
            onClick={() => setShowComposeForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-md hover:bg-slate-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {showComposeForm ? 'Tutup Form Kirim Aspirasi' : 'Kirim Aspirasi Baru'}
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

      {canSubmit && (!isOfficer || showComposeForm) && (
        <form onSubmit={handleMemberSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-semibold">Kirim Aspirasi / Pengaduan</h3>
          {newTicket && (
            <div className="bg-emerald-50 border border-emerald-200 rounded p-3 text-xs space-y-1">
              <p className="font-semibold text-emerald-950">Tiket dibuat: {newTicket.ticketCode}</p>
              <p className="font-mono break-all text-emerald-900">Kode Lacak (Simpan): {newTicket.trackingCode}</p>
            </div>
          )}
          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={mAnon}
              onChange={(e) => setMAnon(e.target.checked)}
              className="accent-[#182B59]"
            />
            <span>Kirim secara Anonim (sistem tidak menautkan akun Anda ke tiket)</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              aria-label="Kategori Aspirasi"
              value={mCat}
              onChange={(e) => setMCat(e.target.value as typeof mCat)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md"
            >
              <option value="aspirasi">Aspirasi</option>
              <option value="pengaduan">Pengaduan</option>
              <option value="saran_organisasi">Saran Organisasi</option>
            </select>
            <select
              aria-label="Unit Tujuan Aspirasi"
              value={mUnitId}
              onChange={(e) => setMUnitId(Number(e.target.value))}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md"
            >
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            required
            minLength={5}
            value={mSubj}
            onChange={(e) => setMSubj(e.target.value)}
            placeholder="Perihal ringkas"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <textarea
            rows={3}
            required
            minLength={10}
            value={mMsg}
            onChange={(e) => setMMsg(e.target.value)}
            placeholder="Uraian aspirasi atau pengaduan..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
          >
            <Send className="w-3.5 h-3.5" />
            Kirim Aspirasi
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
          {submissions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              Belum ada tiket aspirasi pada kotak masuk unit Anda.
            </div>
          ) : (
            submissions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => openDetail(s)}
                className={`w-full text-left p-4 hover:bg-slate-50 space-y-1.5 transition-colors ${
                  selectedId === s.id ? 'bg-sky-50/50' : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-[#182B59]">
                    {s.ticket_code} · {s.unit_name || 'DPD 9 JEMBER'}
                  </span>
                  <span className="font-medium text-slate-700">{statusLabel(s.status)}</span>
                </div>
                <p className="font-semibold text-sm text-slate-900">{s.subject}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    {s.is_anonymous === 1 ? 'Pelapor: Anonim' : `Pelapor: ${s.submitter_username || 'Identitas Terdaftar'}`} ·{' '}
                    {formatTanggalWaktu(s.created_at)}
                  </span>
                  {s.assigned_to_username && (
                    <span className="text-[#0284C7] font-medium">
                      Diteruskan ke: {s.assigned_to_username}
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {selected && (
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-200 pb-3 space-y-1">
              <p className="text-xs font-mono text-slate-500">
                {selected.ticket_code} · Tujuan: {selected.unit_name || 'DPD 9 JEMBER'} ·{' '}
                {selected.is_anonymous === 1
                  ? 'Anonim (Identitas Tidak Disimpan)'
                  : selected.submitter_contact_note || selected.submitter_username}
              </p>
              <h3 className="font-semibold text-slate-900">{selected.subject}</h3>
              {selected.assigned_to_username && (
                <p className="text-xs text-[#0284C7] font-medium">
                  Sedang ditangani / diteruskan kepada: {selected.assigned_to_username}
                </p>
              )}
              <p className="text-sm text-slate-700 whitespace-pre-line pt-1">{selected.message}</p>
            </div>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              <p className="text-xs font-semibold text-slate-700">Riwayat Penanganan</p>
              {updates.map((u) => (
                <div key={u.id} className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs space-y-0.5">
                  <div className="flex justify-between text-slate-500">
                    <span className="font-medium text-slate-800">
                      {u.author_type === 'petugas' ? 'Petugas' : 'Pelapor'} · {statusLabel(u.status_after)}
                    </span>
                    <span>{formatTanggalWaktu(u.created_at)}</span>
                  </div>
                  <p className="text-slate-700">{u.note}</p>
                </div>
              ))}
            </div>

            {canHandleSelected && (
              <form onSubmit={handleUpdateTicket} className="space-y-3 border-t border-slate-200 pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Ubah Status</label>
                    <select
                      aria-label="Ubah Status Tiket"
                      value={handleStatus}
                      onChange={(e) => setHandleStatus(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    >
                      <option value="baru">Baru</option>
                      <option value="ditinjau">Ditinjau</option>
                      <option value="diproses">Diproses</option>
                      <option value="menunggu_informasi">Menunggu Informasi</option>
                      <option value="selesai">Selesai</option>
                      <option value="ditutup">Ditutup</option>
                    </select>
                  </div>

                  {canForwardSelected && (
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Teruskan / Tugaskan ke Pengurus
                      </label>
                      <select
                        aria-label="Teruskan ke Pengurus"
                        value={handleOfficerId}
                        onChange={(e) => setHandleOfficerId(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      >
                        <option value="">-- Tetap / Belum Diteruskan --</option>
                        {officers.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.username}
                            {o.role_summary ? ` — ${o.role_summary}` : ''}
                            {o.unit_name ? ` (${o.unit_name})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <textarea
                  rows={2}
                  required
                  value={handleNote}
                  onChange={(e) => setHandleNote(e.target.value)}
                  placeholder="Catatan tindak lanjut atau instruksi disposisi ke pengurus..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />

                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={handleVisible}
                    onChange={(e) => setHandleVisible(e.target.checked)}
                    className="accent-[#182B59]"
                  />
                  <span>Tampilkan catatan ini kepada pelapor pada halaman pelacakan tiket</span>
                </label>

                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                >
                  <Forward className="w-3.5 h-3.5" />
                  Simpan &amp; Proses Tindak Lanjut
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
