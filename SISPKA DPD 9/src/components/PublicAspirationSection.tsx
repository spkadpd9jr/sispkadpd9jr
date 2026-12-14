import React, { useState } from 'react';
import { Check, Copy, Lock, Search, Send } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatTanggalWaktu, statusLabel } from '../lib/format';

interface UnitOption {
  id: number;
  name: string;
}

interface Props {
  units: UnitOption[];
  anonymityBoundaryNote?: string;
}

interface SubmitResult {
  ticketCode: string;
  trackingCode: string;
  isAnonymous: boolean;
  note: string;
}

interface TrackResult {
  ticket: {
    ticketCode: string;
    isAnonymous: boolean;
    category: string;
    subject: string;
    status: string;
    unitName: string | null;
    createdAt: string;
    updatedAt: string;
  };
  updates: Array<{
    id: number;
    author_type: 'petugas' | 'pelapor';
    status_after: string;
    note: string;
    created_at: string;
  }>;
}

export function PublicAspirationSection({ units, anonymityBoundaryNote }: Props) {
  const [isAnonymous, setIsAnonymous] = useState(true);
  const [category, setCategory] = useState<'aspirasi' | 'pengaduan' | 'saran_organisasi'>('aspirasi');
  const [targetUnitId, setTargetUnitId] = useState<number>(units[0]?.id || 1);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [contactNote, setContactNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<SubmitResult | null>(null);
  const [copied, setCopied] = useState(false);

  // Track state
  const [trackTicketCode, setTrackTicketCode] = useState('');
  const [trackAccessCode, setTrackAccessCode] = useState('');
  const [tracking, setTracking] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [trackResult, setTrackResult] = useState<TrackResult | null>(null);

  // Reply state
  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiRequest<SubmitResult>('/api/public/submissions', {
        method: 'POST',
        body: {
          isAnonymous,
          category,
          targetUnitId,
          subject,
          message,
          contactNote: isAnonymous ? undefined : contactNote,
        },
      });
      setSubmitResult(res);
      setTrackTicketCode(res.ticketCode);
      setTrackAccessCode(res.trackingCode);
      setSubject('');
      setMessage('');
      setContactNote('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Gagal mengirim aspirasi.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTrack(e: React.FormEvent) {
    e.preventDefault();
    setTracking(true);
    setTrackError(null);
    try {
      const res = await apiRequest<TrackResult>('/api/public/submissions/track', {
        method: 'POST',
        body: {
          ticketCode: trackTicketCode.trim(),
          trackingCode: trackAccessCode.trim(),
        },
      });
      setTrackResult(res);
    } catch (err) {
      setTrackResult(null);
      setTrackError(err instanceof Error ? err.message : 'Tiket tidak ditemukan.');
    } finally {
      setTracking(false);
    }
  }

  async function handleReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyText.trim()) return;
    setReplyBusy(true);
    try {
      await apiRequest('/api/public/submissions/reply', {
        method: 'POST',
        body: {
          ticketCode: trackTicketCode.trim(),
          trackingCode: trackAccessCode.trim(),
          note: replyText.trim(),
        },
      });
      setReplyText('');
      const refreshed = await apiRequest<TrackResult>('/api/public/submissions/track', {
        method: 'POST',
        body: {
          ticketCode: trackTicketCode.trim(),
          trackingCode: trackAccessCode.trim(),
        },
      });
      setTrackResult(refreshed);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Gagal mengirim balasan.');
    } finally {
      setReplyBusy(false);
    }
  }

  function copyCredentials() {
    if (!submitResult) return;
    navigator.clipboard.writeText(
      `Nomor Tiket: ${submitResult.ticketCode}\nKode Akses: ${submitResult.trackingCode}`
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-10">
      <div className="border-b border-slate-200 pb-6 space-y-2">
        <h1 className="font-serif text-3xl font-semibold text-[#0F172A]">Kanal Aspirasi &amp; Pengaduan</h1>
        <p className="text-sm text-slate-600 max-w-3xl">
          Sampaikan aspirasi, saran, atau pengaduan terkait tata kelola DPD 9 JEMBER. Isi pengaduan tidak ditampilkan di beranda publik dan hanya dapat diakses oleh petugas yang ditugaskan.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Submit Form */}
        <section className="lg:col-span-7 border border-slate-200 bg-white rounded-lg p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <h2 className="font-serif text-xl font-semibold text-[#0F172A]">Kirim Aspirasi atau Pengaduan</h2>
            <p className="text-xs text-slate-500">
              Pilih mode anonim agar sistem tidak meminta atau menyimpan identitas maupun catatan kontak Anda.
            </p>
          </div>

          {submitResult && (
            <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-5 space-y-3 text-sm text-emerald-950">
              <p className="font-semibold">Aspirasi berhasil diterima</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs bg-white border border-emerald-200 rounded p-3">
                <div>
                  <span className="text-slate-500 block font-sans">Nomor Tiket</span>
                  <strong className="text-sm">{submitResult.ticketCode}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block font-sans">Kode Akses (Simpan Sekali)</span>
                  <strong className="text-sm break-all">{submitResult.trackingCode}</strong>
                </div>
              </div>
              <p className="text-xs text-emerald-900">{submitResult.note}</p>
              <button
                type="button"
                onClick={copyCredentials}
                className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 bg-white border border-emerald-300 rounded hover:bg-emerald-100"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Disalin' : 'Salin Tiket & Kode Akses'}
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="bg-[#F1F5F9] border border-slate-200 rounded-md p-4 space-y-2">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isAnonymous}
                  onChange={(e) => setIsAnonymous(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#182B59]"
                />
                <span className="text-sm">
                  <strong className="block text-[#0F172A]">Kirim secara Anonim (Tanpa Identitas)</strong>
                  <span className="text-xs text-slate-600 block mt-0.5">
                    {anonymityBoundaryNote ||
                      'Dalam mode anonim, sistem tidak menyimpan nama, akun, maupun kontak pelapor pada database tiket ataupun log audit.'}
                  </span>
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="asp-category" className="block text-sm font-medium mb-1">
                  Kategori
                </label>
                <select
                  id="asp-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as 'aspirasi' | 'pengaduan' | 'saran_organisasi')}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  <option value="aspirasi">Aspirasi Anggota / Publik</option>
                  <option value="pengaduan">Pengaduan Tata Kelola / Etik</option>
                  <option value="saran_organisasi">Saran Program Organisasi</option>
                </select>
              </div>

              <div>
                <label htmlFor="asp-unit" className="block text-sm font-medium mb-1">
                  Unit Tujuan
                </label>
                <select
                  id="asp-unit"
                  value={targetUnitId}
                  onChange={(e) => setTargetUnitId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="asp-subject" className="block text-sm font-medium mb-1">
                Judul / Perihal Ringkas
              </label>
              <input
                id="asp-subject"
                type="text"
                required
                minLength={5}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Contoh: Usulan transparansi jadwal rapat anggota"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
              />
            </div>

            <div>
              <label htmlFor="asp-message" className="block text-sm font-medium mb-1">
                Uraian Lengkap
              </label>
              <textarea
                id="asp-message"
                required
                minLength={10}
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tuliskan pokok aspirasi atau kronologi pengaduan secara jelas..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
              />
            </div>

            {!isAnonymous && (
              <div>
                <label htmlFor="asp-contact" className="block text-sm font-medium mb-1">
                  Catatan Identitas / Kontak (Opsional karena tidak anonim)
                </label>
                <input
                  id="asp-contact"
                  type="text"
                  value={contactNote}
                  onChange={(e) => setContactNote(e.target.value)}
                  placeholder="Nama atau kanal kontak untuk konfirmasi petugas"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
            )}

            {submitError && (
              <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2" role="alert">
                {submitError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'Mengirim...' : 'Kirim Aspirasi'}
            </button>
          </form>
        </section>

        {/* Track Status Panel */}
        <section className="lg:col-span-5 border border-slate-200 bg-white rounded-lg p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#182B59]">
              <Lock className="w-4 h-4" />
              <h2 className="font-serif text-xl font-semibold text-[#0F172A]">Lacak Tindak Lanjut Tiket</h2>
            </div>
            <p className="text-xs text-slate-500">
              Masukkan Nomor Tiket dan Kode Akses rahasia yang Anda peroleh saat mengirim laporan.
            </p>
          </div>

          <form onSubmit={handleTrack} className="space-y-4">
            <div>
              <label htmlFor="track-ticket" className="block text-sm font-medium mb-1">
                Nomor Tiket
              </label>
              <input
                id="track-ticket"
                type="text"
                required
                value={trackTicketCode}
                onChange={(e) => setTrackTicketCode(e.target.value)}
                placeholder="ASP-XXXX-XXXX"
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="track-code" className="block text-sm font-medium mb-1">
                Kode Akses
              </label>
              <input
                id="track-code"
                type="text"
                required
                value={trackAccessCode}
                onChange={(e) => setTrackAccessCode(e.target.value)}
                placeholder="Tempel kode akses satu kali"
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>

            {trackError && (
              <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2" role="alert">
                {trackError}
              </p>
            )}

            <button
              type="submit"
              disabled={tracking}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#0F172A] text-white rounded-md hover:bg-slate-800 disabled:opacity-60"
            >
              <Search className="w-4 h-4" />
              {tracking ? 'Memeriksa...' : 'Periksa Status Tiket'}
            </button>
          </form>

          {trackResult && (
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <div className="space-y-1">
                <p className="text-xs text-slate-500 font-mono">
                  {trackResult.ticket.ticketCode} · {trackResult.ticket.isAnonymous ? 'Mode Anonim' : 'Dengan Kontak'}
                </p>
                <h3 className="font-semibold text-[#0F172A]">{trackResult.ticket.subject}</h3>
                <p className="text-sm">
                  Status saat ini:{' '}
                  <span className="font-semibold text-[#182B59]">
                    {statusLabel(trackResult.ticket.status)}
                  </span>
                </p>
              </div>

              <div className="space-y-2.5">
                <p className="text-xs uppercase tracking-wider text-slate-500 font-medium">Riwayat Tindak Lanjut</p>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {trackResult.updates.map((upd) => (
                    <div key={upd.id} className="bg-[#F8FAFC] border border-slate-200 rounded p-3 text-xs space-y-1">
                      <div className="flex justify-between text-slate-500">
                        <span className="font-medium text-[#0F172A]">
                          {upd.author_type === 'petugas' ? 'Petugas Penanganan' : 'Pelapor'}
                        </span>
                        <span>{formatTanggalWaktu(upd.created_at)}</span>
                      </div>
                      <p className="text-slate-700 text-sm">{upd.note}</p>
                    </div>
                  ))}
                </div>
              </div>

              {trackResult.ticket.status !== 'selesai' && trackResult.ticket.status !== 'ditutup' && (
                <form onSubmit={handleReply} className="space-y-2 pt-2 border-t border-slate-200">
                  <label htmlFor="reporter-reply" className="block text-xs font-medium text-slate-700">
                    Tambahkan Keterangan / Balasan untuk Petugas
                  </label>
                  <textarea
                    id="reporter-reply"
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Tulis informasi tambahan tanpa membuka identitas Anda..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                  <button
                    type="submit"
                    disabled={replyBusy}
                    className="px-3 py-1.5 text-xs font-medium bg-[#182B59] text-white rounded hover:bg-[#112044] disabled:opacity-60"
                  >
                    {replyBusy ? 'Mengirim...' : 'Kirim Balasan'}
                  </button>
                </form>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
