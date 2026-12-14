import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Download,
  Eye,
  FileArchive,
  Inbox,
  MailOpen,
  Plus,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { formatTanggal, formatTanggalWaktu, statusLabel } from '../../lib/format';
import type { AuthUser, CorrespondenceRecipientMode, OrganizationalUnit } from '../../shared/types';

interface LetterRow {
  id: number;
  direction: 'masuk' | 'keluar';
  letter_number: string;
  letter_date: string;
  subject: string;
  body?: string | null;
  counterparty: string;
  recipient_mode?: CorrespondenceRecipientMode;
  recipient_summary?: string | null;
  sender_username?: string | null;
  notes?: string | null;
  unit_name: string;
  classification: 'biasa' | 'terbatas' | 'rahasia';
  follow_up_status: string;
  attachment_id: number | null;
  attachment_name: string | null;
  is_read?: number;
  read_at?: string | null;
}

interface RecipientsDirectory {
  dpcUnits: Array<{ id: number; code: string; name: string; status: string }>;
  pengurus: Array<{
    user_id: number;
    username: string;
    display_name: string;
    nipp: string | null;
    unit_name: string | null;
    role_names: string | null;
  }>;
  anggota: Array<{
    id: number;
    full_name: string;
    nipp: string;
    unit_id: number;
    unit_name: string;
    user_id: number | null;
    username: string | null;
    user_status: string | null;
  }>;
}

interface MeetingRow {
  id: number;
  title: string;
  unit_name: string;
  meeting_type: string;
  scheduled_at: string;
  location_or_link: string;
  agenda: string;
  minutes_summary: string | null;
  status: string;
}

interface ActionItemRow {
  id: number;
  title: string;
  unit_name: string;
  assigned_username: string | null;
  due_date: string | null;
  status: 'terbuka' | 'dikerjakan' | 'selesai';
}

interface Props {
  user: AuthUser;
}

export function CorrespondenceMeetingsPanel({ user }: Props) {
  const canViewLetters = user.permissions.includes('correspondence:view');
  const canManageLetters = user.permissions.includes('correspondence:manage');
  const canViewMeetings = user.permissions.includes('meetings:view');
  const canManageMeetings = user.permissions.includes('meetings:manage');

  const [subTab, setSubTab] = useState<'inbox' | 'correspondence' | 'meetings'>(
    canViewLetters ? 'correspondence' : 'inbox'
  );
  const [inboxLetters, setInboxLetters] = useState<LetterRow[]>([]);
  const [letters, setLetters] = useState<LetterRow[]>([]);
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [actionItems, setActionItems] = useState<ActionItemRow[]>([]);
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [directory, setDirectory] = useState<RecipientsDirectory>({ dpcUnits: [], pengurus: [], anggota: [] });
  const [letterSearch, setLetterSearch] = useState('');
  const [selectedLetter, setSelectedLetter] = useState<{ letter: LetterRow; source: 'inbox' | 'archive' } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Send / Archive Letter form
  const [showLetterForm, setShowLetterForm] = useState(false);
  const [lDir, setLDir] = useState<'masuk' | 'keluar'>('keluar');
  const [lUnitId, setLUnitId] = useState<number>(user.primaryUnitId || 1);
  const [lNumber, setLNumber] = useState('');
  const [lPatternUsed, setLPatternUsed] = useState('');
  const [lDate, setLDate] = useState(new Date().toISOString().slice(0, 10));
  const [lSubject, setLSubject] = useState('');
  const [lBody, setLBody] = useState('');
  const [lNotes, setLNotes] = useState('');
  const [lRecipientMode, setLRecipientMode] = useState<CorrespondenceRecipientMode>('dpc');
  const [lCounterparty, setLCounterparty] = useState('');
  const [lRecipientUnitIds, setLRecipientUnitIds] = useState<number[]>([]);
  const [lRecipientUserIds, setLRecipientUserIds] = useState<number[]>([]);
  const [lRecipientMemberIds, setLRecipientMemberIds] = useState<number[]>([]);
  const [recipientSearch, setRecipientSearch] = useState('');
  const [lClass, setLClass] = useState<'biasa' | 'terbatas' | 'rahasia'>('biasa');
  const [lFile, setLFile] = useState<File | null>(null);
  const [submittingLetter, setSubmittingLetter] = useState(false);
  const letterFileInputRef = useRef<HTMLInputElement | null>(null);

  // Meeting form
  const [showMeetingForm, setShowMeetingForm] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mUnitId, setMUnitId] = useState<number>(user.primaryUnitId || 1);
  const [mScheduled, setMScheduled] = useState('2026-12-15T10:00');
  const [mLocation, setMLocation] = useState('');
  const [mAgenda, setMAgenda] = useState('');

  // Minutes edit
  const [editingMeetingId, setEditingMeetingId] = useState<number | null>(null);
  const [minutesText, setMinutesText] = useState('');
  const [minutesStatus, setMinutesStatus] = useState<'dijadwalkan' | 'berlangsung' | 'selesai' | 'dibatalkan'>('selesai');

  // Action item form
  const [aiTitle, setAiTitle] = useState('');
  const [aiDueDate, setAiDueDate] = useState('');

  async function loadAll(searchOverride?: string) {
    const q = searchOverride !== undefined ? searchOverride : letterSearch;
    try {
      const [uRes, inboxRes, lRes, mRes, dirRes] = await Promise.all([
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
        apiRequest<{ letters: LetterRow[] }>('/api/internal/correspondence/inbox'),
        canViewLetters
          ? apiRequest<{ letters: LetterRow[] }>(`/api/internal/correspondence?q=${encodeURIComponent(q)}`)
          : Promise.resolve({ letters: [] }),
        canViewMeetings
          ? apiRequest<{ meetings: MeetingRow[]; actionItems: ActionItemRow[] }>('/api/internal/meetings')
          : Promise.resolve({ meetings: [], actionItems: [] }),
        canManageLetters
          ? apiRequest<RecipientsDirectory>('/api/internal/correspondence/recipients-directory')
          : Promise.resolve({ dpcUnits: [], pengurus: [], anggota: [] }),
      ]);
      setUnits(uRes.units);
      setInboxLetters(inboxRes.letters);
      setLetters(lRes.letters);
      setMeetings(mRes.meetings);
      setActionItems(mRes.actionItems);
      setDirectory(dirRes);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat data operasional.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, [letterSearch]);

  async function suggestLetterNumber(dir: 'masuk' | 'keluar', uId: number) {
    try {
      const res = await apiRequest<{ suggestion: string; pattern: string }>(
        `/api/internal/correspondence/next-number?unitId=${uId}&direction=${dir}`
      );
      setLNumber(res.suggestion);
      setLPatternUsed(res.pattern);
    } catch {
      // ignore
    }
  }

  function toggleIdInList(list: number[], id: number, setter: React.Dispatch<React.SetStateAction<number[]>>) {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  async function openLetterDetail(letter: LetterRow, source: 'inbox' | 'archive') {
    setSelectedLetter({ letter, source });
    if (source === 'inbox' && letter.is_read === 0) {
      try {
        await apiRequest(`/api/internal/correspondence/${letter.id}/read`, { method: 'POST' });
        setInboxLetters((prev) =>
          prev.map((x) => (x.id === letter.id ? { ...x, is_read: 1, read_at: new Date().toISOString() } : x))
        );
      } catch {
        // non-blocking
      }
    }
  }

  async function handleCreateLetter(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    const isArchiveMode = lDir === 'masuk';

    if (!isArchiveMode) {
      if (lBody.trim().length < 5) {
        setFeedback({ type: 'err', msg: 'Isi surat wajib diisi minimal 5 karakter.' });
        return;
      }
      if (lRecipientMode === 'dpc' && lRecipientUnitIds.length === 0) {
        setFeedback({ type: 'err', msg: 'Pilih minimal satu unit DPC tujuan surat.' });
        return;
      }
      if (lRecipientMode === 'pengurus' && lRecipientUserIds.length === 0) {
        setFeedback({ type: 'err', msg: 'Pilih minimal satu pengurus tujuan surat.' });
        return;
      }
      if (lRecipientMode === 'anggota' && lRecipientMemberIds.length === 0) {
        setFeedback({ type: 'err', msg: 'Pilih minimal satu anggota terdaftar tujuan surat.' });
        return;
      }
      if (lRecipientMode === 'eksternal' && lCounterparty.trim().length < 2) {
        setFeedback({ type: 'err', msg: 'Nama pihak eksternal tujuan surat wajib diisi.' });
        return;
      }
    }

    setSubmittingLetter(true);
    try {
      let attachmentId: number | null = null;
      if (lFile) {
        const fd = new FormData();
        fd.append('file', lFile);
        fd.append('module', 'correspondence');
        fd.append('unit_id', String(lUnitId));
        fd.append('classification', lClass === 'biasa' ? 'internal' : lClass);
        const up = await apiRequest<{ id: number }>('/api/internal/files/upload', {
          method: 'POST',
          body: fd,
          isFormData: true,
        });
        attachmentId = up.id;
      }

      const effectiveRecipientMode: CorrespondenceRecipientMode = isArchiveMode
        ? 'arsip'
        : lRecipientMode === 'arsip'
          ? 'dpc'
          : lRecipientMode;

      const res = await apiRequest<{ id: number; mode?: string; deliveredUsersCount?: number }>(
        '/api/internal/correspondence',
        {
          method: 'POST',
          body: {
            direction: lDir,
            letter_number: lNumber,
            number_pattern_used: lPatternUsed || undefined,
            letter_date: lDate,
            subject: lSubject,
            body: lBody,
            notes: lNotes || undefined,
            recipient_mode: effectiveRecipientMode,
            counterparty: !isArchiveMode && effectiveRecipientMode === 'eksternal' ? lCounterparty : undefined,
            recipient_unit_ids: !isArchiveMode && effectiveRecipientMode === 'dpc' ? lRecipientUnitIds : undefined,
            recipient_user_ids: !isArchiveMode && effectiveRecipientMode === 'pengurus' ? lRecipientUserIds : undefined,
            recipient_member_ids: !isArchiveMode && effectiveRecipientMode === 'anggota' ? lRecipientMemberIds : undefined,
            unit_id: lUnitId,
            classification: lClass,
            attachment_id: attachmentId,
          },
        }
      );

      setLNumber('');
      setLSubject('');
      setLBody('');
      setLNotes('');
      setLCounterparty('');
      setLRecipientUnitIds([]);
      setLRecipientUserIds([]);
      setLRecipientMemberIds([]);
      setRecipientSearch('');
      setLFile(null);
      if (letterFileInputRef.current) letterFileInputRef.current.value = '';
      setShowLetterForm(false);
      setLetterSearch('');

      if (isArchiveMode) {
        setFeedback({
          type: 'ok',
          msg: 'Dokumen berhasil disimpan langsung ke riwayat arsip tanpa pengiriman ke penerima.',
        });
      } else {
        const deliveredInfo =
          effectiveRecipientMode !== 'eksternal'
            ? ` ke ${res.deliveredUsersCount ?? 0} akun penerima aktif di Kotak Masuk`
            : '';
        setFeedback({
          type: 'ok',
          msg: `Surat berhasil dikirim${deliveredInfo} dan otomatis tercatat di riwayat arsip Anda.`,
        });
      }
      await loadAll('');
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan surat.' });
    } finally {
      setSubmittingLetter(false);
    }
  }

  async function handleLetterStatus(id: number, follow_up_status: string) {
    try {
      await apiRequest(`/api/internal/correspondence/${id}/status`, {
        method: 'PATCH',
        body: { follow_up_status },
      });
      await loadAll();
    } catch {
      // ignore
    }
  }

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/internal/meetings', {
        method: 'POST',
        body: {
          title: mTitle,
          unit_id: mUnitId,
          scheduled_at: mScheduled,
          location_or_link: mLocation,
          agenda: mAgenda,
        },
      });
      setMTitle('');
      setMLocation('');
      setMAgenda('');
      setShowMeetingForm(false);
      setFeedback({ type: 'ok', msg: 'Agenda rapat dijadwalkan dan notifikasi internal dikirim ke unit terkait.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menjadwalkan rapat.' });
    }
  }

  async function handleSaveMinutes(e: React.FormEvent) {
    e.preventDefault();
    if (!editingMeetingId) return;
    try {
      await apiRequest(`/api/internal/meetings/${editingMeetingId}/minutes`, {
        method: 'PATCH',
        body: { minutes_summary: minutesText, status: minutesStatus },
      });
      setEditingMeetingId(null);
      setFeedback({ type: 'ok', msg: 'Notulen rapat diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan notulen.' });
    }
  }

  async function handleAddActionItem(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/internal/action-items', {
        method: 'POST',
        body: {
          title: aiTitle,
          unit_id: user.primaryUnitId || 1,
          due_date: aiDueDate || null,
        },
      });
      setAiTitle('');
      setAiDueDate('');
      setFeedback({ type: 'ok', msg: 'Tugas tindak lanjut ditambahkan.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menambah tugas.' });
    }
  }

  async function handleActionStatus(id: number, status: 'terbuka' | 'dikerjakan' | 'selesai') {
    try {
      await apiRequest(`/api/internal/action-items/${id}/status`, {
        method: 'PATCH',
        body: { status },
      });
      await loadAll();
    } catch {
      // ignore
    }
  }

  const unreadInboxCount = inboxLetters.filter((l) => l.is_read === 0).length;
  const qRec = recipientSearch.trim().toLowerCase();
  const filteredDpcUnits = directory.dpcUnits.filter(
    (u) => !qRec || u.name.toLowerCase().includes(qRec) || u.code.toLowerCase().includes(qRec)
  );
  const filteredPengurus = directory.pengurus.filter(
    (p) =>
      !qRec ||
      p.display_name.toLowerCase().includes(qRec) ||
      p.username.toLowerCase().includes(qRec) ||
      (p.nipp && p.nipp.toLowerCase().includes(qRec)) ||
      (p.unit_name && p.unit_name.toLowerCase().includes(qRec))
  );
  const filteredAnggota = directory.anggota.filter(
    (a) =>
      !qRec ||
      a.full_name.toLowerCase().includes(qRec) ||
      a.nipp.toLowerCase().includes(qRec) ||
      a.unit_name.toLowerCase().includes(qRec)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {canViewLetters && (
            <button
              type="button"
              onClick={() => setSubTab('correspondence')}
              className={`px-3 py-1.5 text-xs font-medium rounded ${
                subTab === 'correspondence' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Arsip &amp; Kirim Surat
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('inbox')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded ${
              subTab === 'inbox' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            Kotak Masuk Surat
            {unreadInboxCount > 0 && (
              <span className="font-mono text-[11px] font-semibold text-[#182B59]">({unreadInboxCount})</span>
            )}
          </button>
          {canViewMeetings && (
            <button
              type="button"
              onClick={() => setSubTab('meetings')}
              className={`px-3 py-1.5 text-xs font-medium rounded ${
                subTab === 'meetings' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Rapat &amp; Tindak Lanjut
            </button>
          )}
        </div>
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

      {/* LETTER READER DRAWER/CARD */}
      {selectedLetter && (
        <div className="bg-white border-2 border-[#182B59]/30 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
            <div className="space-y-1">
              <p className="text-xs font-mono text-slate-500">
                {selectedLetter.letter.letter_number} · {formatTanggal(selectedLetter.letter.letter_date)} · Klasifikasi:{' '}
                {selectedLetter.letter.classification}
              </p>
              <h3 className="text-base font-semibold text-slate-900">{selectedLetter.letter.subject}</h3>
              <p className="text-xs text-slate-600">
                Unit: {selectedLetter.letter.unit_name}
                {selectedLetter.letter.sender_username ? ` · Pengirim: ${selectedLetter.letter.sender_username}` : ''} ·{' '}
                {selectedLetter.letter.direction === 'masuk' || selectedLetter.letter.recipient_mode === 'arsip'
                  ? 'Arsip Dokumen Internal'
                  : `Tujuan: ${selectedLetter.letter.recipient_summary || selectedLetter.letter.counterparty}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedLetter(null)}
              aria-label="Tutup tampilan surat"
              className="p-1.5 text-slate-500 hover:bg-slate-100 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 text-sm text-slate-800 whitespace-pre-line leading-relaxed">
            {selectedLetter.letter.body || 'Isi surat tidak tercatat.'}
          </div>

          {selectedLetter.letter.notes && (
            <p className="text-xs text-slate-600">
              <strong>Catatan:</strong> {selectedLetter.letter.notes}
            </p>
          )}

          {selectedLetter.letter.attachment_id && (
            <div>
              <button
                type="button"
                onClick={() =>
                  downloadProtectedFile(
                    `/api/internal/files/${selectedLetter.letter.attachment_id}`,
                    selectedLetter.letter.attachment_name || 'dokumen-surat'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#182B59] text-white rounded hover:bg-[#112044]"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh Lampiran ({selectedLetter.letter.attachment_name || 'Dokumen'})
              </button>
            </div>
          )}
        </div>
      )}

      {/* INBOX TAB (ALL AUTHENTICATED USERS) */}
      {subTab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Kotak Masuk Surat Diterima</h3>
              <p className="text-xs text-slate-600">
                Menampilkan surat yang dikirim langsung ke unit DPC Anda, jabatan pengurus Anda, atau NIPP anggota Anda.
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {inboxLetters.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                <MailOpen className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                Belum ada surat yang masuk ke akun Anda.
              </div>
            ) : (
              inboxLetters.map((l) => (
                <div
                  key={l.id}
                  className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                    l.is_read === 0 ? 'bg-blue-50/40' : ''
                  }`}
                >
                  <div className="space-y-1">
                    <p className="text-xs font-mono text-slate-500">
                      {l.is_read === 0 && <strong className="text-[#182B59] mr-1.5">[BARU]</strong>}
                      {l.letter_number} · {formatTanggal(l.letter_date)} · Klasifikasi: {l.classification}
                    </p>
                    <h4 className="font-semibold text-sm text-slate-900">{l.subject}</h4>
                    <p className="text-xs text-slate-600">
                      Dari unit: {l.unit_name}
                      {l.sender_username ? ` (${l.sender_username})` : ''} · Tujuan: {l.recipient_summary || l.counterparty}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => openLetterDetail(l, 'inbox')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium bg-[#182B59] text-white rounded hover:bg-[#112044]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Baca Isi Surat
                    </button>
                    {l.attachment_id && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadProtectedFile(`/api/internal/files/${l.attachment_id}`, l.attachment_name || 'dokumen')
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 bg-white rounded hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* CORRESPONDENCE ARCHIVE & SEND TAB */}
      {subTab === 'correspondence' && canViewLetters && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Cari surat atau arsip"
                value={letterSearch}
                onChange={(e) => setLetterSearch(e.target.value)}
                placeholder="Cari nomor, perihal, atau penerima..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>

            {canManageLetters && (
              <button
                type="button"
                onClick={() => {
                  const next = !showLetterForm;
                  setShowLetterForm(next);
                  if (next && !lNumber) suggestLetterNumber(lDir, lUnitId);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
              >
                <Plus className="w-4 h-4" />
                {showLetterForm ? 'Tutup Form' : 'Kirim / Catat Surat'}
              </button>
            )}
          </div>

          {showLetterForm && canManageLetters && (
            <form onSubmit={handleCreateLetter} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-semibold">Kirim Surat &amp; Arsip Dokumen</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="letter-direction" className="block text-xs font-medium mb-1">
                    Arah Surat
                  </label>
                  <select
                    id="letter-direction"
                    value={lDir}
                    onChange={(e) => {
                      const d = e.target.value as 'masuk' | 'keluar';
                      setLDir(d);
                      if (d === 'keluar' && lRecipientMode === 'arsip') {
                        setLRecipientMode('dpc');
                      }
                      suggestLetterNumber(d, lUnitId);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="keluar">Kirim Surat</option>
                    <option value="masuk">Arsip Dokumen</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Unit Pengirim / Pencatat</label>
                  <select
                    value={lUnitId}
                    onChange={(e) => {
                      const u = Number(e.target.value);
                      setLUnitId(u);
                      suggestLetterNumber(lDir, u);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Klasifikasi Akses</label>
                  <select
                    value={lClass}
                    onChange={(e) => setLClass(e.target.value as typeof lClass)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="biasa">Biasa</option>
                    <option value="terbatas">Terbatas</option>
                    <option value="rahasia">Rahasia</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Nomor Surat</label>
                  <input
                    type="text"
                    required
                    value={lNumber}
                    onChange={(e) => setLNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Tanggal Surat</label>
                  <input
                    type="date"
                    required
                    value={lDate}
                    onChange={(e) => setLDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Perihal</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={lSubject}
                    onChange={(e) => setLSubject(e.target.value)}
                    placeholder="Perihal atau judul surat..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Tujuan / Penerima Selector — hanya muncul saat memilih Kirim Surat */}
              {lDir === 'keluar' && (
              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Tujuan / Penerima Surat (Wajib dipilih saat Kirim Surat)
                  </span>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {[
                      { id: 'dpc', label: 'Unit DPC' },
                      { id: 'pengurus', label: 'Pengurus' },
                      { id: 'anggota', label: 'Anggota Terdaftar (NIPP)' },
                      { id: 'eksternal', label: 'Pihak Eksternal' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setLRecipientMode(opt.id as CorrespondenceRecipientMode);
                          setRecipientSearch('');
                        }}
                        className={`px-3 py-1.5 rounded-md border font-medium ${
                          lRecipientMode === opt.id
                            ? 'bg-[#182B59] text-white border-[#182B59]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {lRecipientMode === 'eksternal' ? (
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      Tujuan / Penerima Eksternal
                    </label>
                    <input
                      type="text"
                      required
                      value={lCounterparty}
                      onChange={(e) => setLCounterparty(e.target.value)}
                      placeholder="Nama instansi, mitra, atau penerima eksternal..."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={recipientSearch}
                        onChange={(e) => setRecipientSearch(e.target.value)}
                        placeholder={
                          lRecipientMode === 'dpc'
                            ? 'Cari nama atau kode DPC...'
                            : lRecipientMode === 'pengurus'
                              ? 'Cari nama pengurus, jabatan, atau NIPP...'
                              : 'Cari NIPP, nama anggota, atau unit...'
                        }
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>

                    {lRecipientMode === 'dpc' && (
                      <div className="max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                        {filteredDpcUnits.length === 0 ? (
                          <p className="p-3 text-xs text-slate-500">Tidak ada unit DPC yang cocok.</p>
                        ) : (
                          filteredDpcUnits.map((u) => (
                            <label
                              key={u.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={lRecipientUnitIds.includes(u.id)}
                                  onChange={() => toggleIdInList(lRecipientUnitIds, u.id, setLRecipientUnitIds)}
                                />
                                <span className="font-mono text-slate-600">{u.code}</span>
                                <span className="font-medium text-slate-900">{u.name}</span>
                              </div>
                            </label>
                          ))
                        )}
                      </div>
                    )}

                    {lRecipientMode === 'pengurus' && (
                      <div className="max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                        {filteredPengurus.length === 0 ? (
                          <p className="p-3 text-xs text-slate-500">Tidak ada akun pengurus yang cocok.</p>
                        ) : (
                          filteredPengurus.map((p) => (
                            <label
                              key={p.user_id}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={lRecipientUserIds.includes(p.user_id)}
                                  onChange={() => toggleIdInList(lRecipientUserIds, p.user_id, setLRecipientUserIds)}
                                />
                                <span className="font-medium text-slate-900 truncate">{p.display_name}</span>
                                {p.nipp && (
                                  <span className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded">
                                    {p.nipp}
                                  </span>
                                )}
                                <span className="text-slate-500 truncate">· {p.role_names || p.username}</span>
                              </div>
                              <span className="text-[11px] text-slate-500 shrink-0">{p.unit_name || '-'}</span>
                            </label>
                          ))
                        )}
                      </div>
                    )}

                    {lRecipientMode === 'anggota' && (
                      <div className="max-h-48 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                        {filteredAnggota.length === 0 ? (
                          <p className="p-3 text-xs text-slate-500">Tidak ada anggota terdaftar yang cocok.</p>
                        ) : (
                          filteredAnggota.map((a) => {
                            const hasAccount = Boolean(a.user_id && a.user_status === 'aktif');
                            return (
                              <label
                                key={a.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={lRecipientMemberIds.includes(a.id)}
                                    onChange={() => toggleIdInList(lRecipientMemberIds, a.id, setLRecipientMemberIds)}
                                  />
                                  <span className="font-mono font-semibold bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                                    {a.nipp}
                                  </span>
                                  <span className="font-medium text-slate-900 truncate">{a.full_name}</span>
                                  <span className="text-slate-500 truncate">· {a.unit_name}</span>
                                </div>
                                <span className={`text-[11px] shrink-0 ${hasAccount ? 'text-emerald-700' : 'text-amber-700'}`}>
                                  {hasAccount ? `Akun: ${a.username}` : 'Belum ada akun login'}
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}

              <div>
                <label className="block text-xs font-medium mb-1">
                  {lDir === 'masuk' ? 'Isi / Ringkasan Dokumen (Opsional)' : 'Isi Surat'}
                </label>
                <textarea
                  rows={5}
                  required={lDir === 'keluar'}
                  minLength={lDir === 'keluar' ? 5 : undefined}
                  aria-label="Isi Surat"
                  value={lBody}
                  onChange={(e) => setLBody(e.target.value)}
                  placeholder={
                    lDir === 'masuk'
                      ? 'Ringkasan atau catatan isi dokumen yang diarsipkan (opsional)...'
                      : 'Tuliskan isi lengkap surat resmi atau instruksi untuk penerima...'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Catatan Tambahan (Opsional)</label>
                <input
                  type="text"
                  value={lNotes}
                  onChange={(e) => setLNotes(e.target.value)}
                  placeholder="Instruksi tindak lanjut singkat..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {/* Styled Upload Button */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700">
                  Dokumen Lampiran Surat / Arsip (PDF, DOC/DOCX, JPG, PNG, WEBP · Maks 10 MB)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={letterFileInputRef}
                    type="file"
                    accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp"
                    onChange={(e) => setLFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => letterFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-100 text-slate-800 border border-slate-300 rounded-md hover:bg-slate-200"
                  >
                    <Upload className="w-4 h-4 text-[#182B59]" />
                    {lFile ? 'Ganti Dokumen Surat / Arsip' : 'Unggah Dokumen Surat / Arsip'}
                  </button>
                  {lFile && (
                    <span className="inline-flex items-center gap-2 px-2.5 py-1 text-xs bg-blue-50 text-slate-800 border border-blue-200 rounded-md">
                      <span className="truncate max-w-[240px]">{lFile.name}</span>
                      <span className="text-slate-500 font-mono">
                        ({Math.max(1, Math.round(lFile.size / 1024))} KB)
                      </span>
                      <button
                        type="button"
                        aria-label="Hapus file lampiran surat"
                        onClick={() => {
                          setLFile(null);
                          if (letterFileInputRef.current) letterFileInputRef.current.value = '';
                        }}
                        className="text-red-700 hover:text-red-900"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  )}
                </div>
              </div>

              <div>
                <button
                  type="submit"
                  disabled={submittingLetter}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
                >
                  {lDir === 'masuk' ? (
                    <FileArchive className="w-3.5 h-3.5" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {submittingLetter
                    ? lDir === 'masuk'
                      ? 'Menyimpan Arsip...'
                      : 'Mengirim & Menyimpan...'
                    : lDir === 'masuk'
                      ? 'Simpan ke Riwayat Arsip'
                      : 'Kirim & Simpan ke Arsip Surat'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {letters.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                <FileArchive className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                Belum ada arsip surat tercatat.
              </div>
            ) : (
              letters.map((l) => {
                const isArchive = l.direction === 'masuk' || l.recipient_mode === 'arsip';
                return (
                <div key={l.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-mono text-slate-500">
                      {isArchive ? 'ARSIP DOKUMEN' : 'KIRIM SURAT'} · {l.letter_number} · {formatTanggal(l.letter_date)} ·{' '}
                      Klasifikasi: {l.classification}
                    </p>
                    <h4 className="font-semibold text-sm text-slate-900">{l.subject}</h4>
                    <p className="text-xs text-slate-600">
                      {isArchive
                        ? 'Arsip Internal (Tanpa Pengiriman)'
                        : `Tujuan: ${l.recipient_summary || l.counterparty}`}{' '}
                      · Unit: {l.unit_name}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => openLetterDetail(l, 'archive')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded hover:bg-slate-50"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Baca Isi Surat
                    </button>
                    {l.attachment_id && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadProtectedFile(`/api/internal/files/${l.attachment_id}`, l.attachment_name || 'dokumen')
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Unduh
                      </button>
                    )}
                    {canManageLetters ? (
                      <select
                        aria-label={`Status surat ${l.letter_number}`}
                        value={l.follow_up_status}
                        onChange={(e) => handleLetterStatus(l.id, e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      >
                        <option value="perlu_tindak_lanjut">Perlu Tindak Lanjut</option>
                        <option value="diproses">Diproses</option>
                        <option value="selesai">Selesai</option>
                        <option value="diarsipkan">Diarsipkan</option>
                      </select>
                    ) : (
                      <span>{statusLabel(l.follow_up_status)}</span>
                    )}
                  </div>
                </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* MEETINGS & ACTION ITEMS TAB */}
      {subTab === 'meetings' && canViewMeetings && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Agenda &amp; Notulen Rapat</h3>
              {canManageMeetings && (
                <button
                  type="button"
                  onClick={() => setShowMeetingForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#182B59] text-white rounded hover:bg-[#112044]"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  {showMeetingForm ? 'Tutup' : 'Jadwalkan Rapat'}
                </button>
              )}
            </div>

            {showMeetingForm && canManageMeetings && (
              <form onSubmit={handleCreateMeeting} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <input
                  type="text"
                  required
                  value={mTitle}
                  onChange={(e) => setMTitle(e.target.value)}
                  placeholder="Judul rapat internal"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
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
                  <input
                    type="datetime-local"
                    required
                    value={mScheduled}
                    onChange={(e) => setMScheduled(e.target.value)}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={mLocation}
                  onChange={(e) => setMLocation(e.target.value)}
                  placeholder="Lokasi rapat atau tautan rapat daring"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <textarea
                  rows={2}
                  required
                  value={mAgenda}
                  onChange={(e) => setMAgenda(e.target.value)}
                  placeholder="Pokok agenda pembahasan..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                >
                  Simpan &amp; Kirim Undangan Internal
                </button>
              </form>
            )}

            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
              {meetings.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-600">Belum ada jadwal rapat.</div>
              ) : (
                meetings.map((m) => (
                  <div key={m.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-slate-500">
                          {m.unit_name} · {formatTanggalWaktu(m.scheduled_at)} · {statusLabel(m.status)}
                        </p>
                        <h4 className="font-semibold text-sm text-slate-900">{m.title}</h4>
                        <p className="text-xs text-slate-600">Lokasi: {m.location_or_link}</p>
                      </div>
                      {canManageMeetings && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMeetingId(m.id);
                            setMinutesText(m.minutes_summary || '');
                            setMinutesStatus(m.status as typeof minutesStatus);
                          }}
                          className="px-2.5 py-1 text-xs border border-slate-300 rounded hover:bg-slate-50"
                        >
                          Notulen
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-700">Agenda: {m.agenda}</p>
                    {m.minutes_summary && (
                      <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-xs text-slate-700">
                        <strong>Notulen:</strong> {m.minutes_summary}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {editingMeetingId && (
              <form onSubmit={handleSaveMinutes} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <h4 className="text-sm font-semibold">Catat Notulen Rapat #{editingMeetingId}</h4>
                <select
                  value={minutesStatus}
                  onChange={(e) => setMinutesStatus(e.target.value as typeof minutesStatus)}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                >
                  <option value="dijadwalkan">Dijadwalkan</option>
                  <option value="berlangsung">Berlangsung</option>
                  <option value="selesai">Selesai</option>
                  <option value="dibatalkan">Dibatalkan</option>
                </select>
                <textarea
                  rows={3}
                  value={minutesText}
                  onChange={(e) => setMinutesText(e.target.value)}
                  placeholder="Ringkasan keputusan dan catatan rapat..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium bg-[#182B59] text-white rounded"
                  >
                    Simpan Notulen
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMeetingId(null)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded"
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="lg:col-span-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Tindak Lanjut / Tugas Unit</h3>
            {canManageMeetings && (
              <form onSubmit={handleAddActionItem} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <input
                  type="text"
                  required
                  value={aiTitle}
                  onChange={(e) => setAiTitle(e.target.value)}
                  placeholder="Tugas tindak lanjut baru..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={aiDueDate}
                    onChange={(e) => setAiDueDate(e.target.value)}
                    className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md"
                  >
                    Tambah
                  </button>
                </div>
              </form>
            )}

            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
              {actionItems.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-600">Belum ada tugas tindak lanjut.</div>
              ) : (
                actionItems.map((ai) => (
                  <div key={ai.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{ai.title}</p>
                      <p className="text-xs text-slate-500">
                        {ai.unit_name} {ai.due_date ? `· Tenggat: ${formatTanggal(ai.due_date)}` : ''}
                      </p>
                    </div>
                    <select
                      aria-label={`Status tugas ${ai.title}`}
                      value={ai.status}
                      onChange={(e) => handleActionStatus(ai.id, e.target.value as typeof ai.status)}
                      className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="terbuka">Terbuka</option>
                      <option value="dikerjakan">Dikerjakan</option>
                      <option value="selesai">Selesai</option>
                    </select>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
