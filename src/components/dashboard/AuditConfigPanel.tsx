import React, { useEffect, useState } from 'react';
import { Bell, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatTanggalWaktu } from '../../lib/format';
import type { AuthUser } from '../../shared/types';

interface AuditRow {
  id: number;
  actor_label: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  outcome: string;
  summary: string;
  created_at: string;
}

interface ConfigRow {
  key: string;
  value: Record<string, unknown>;
  description: string;
  updatedAt: string;
}

interface Props {
  user: AuthUser;
}

export function AuditConfigPanel({ user }: Props) {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [configs, setConfigs] = useState<ConfigRow[]>([]);
  const [prefs, setPrefs] = useState({ in_app_enabled: true, email_adapter_enabled: false, sms_adapter_enabled: false });
  const [extNote, setExtNote] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Editable letter patterns
  const [inPattern, setInPattern] = useState('{NO}/SM/{UNIT}/{BLN_ROMAWI}/{THN}');
  const [outPattern, setOutPattern] = useState('{NO}/SK/{UNIT}/{BLN_ROMAWI}/{THN}');

  // Editable organization placeholders
  const [addrPlaceholder, setAddrPlaceholder] = useState('');
  const [contactPlaceholder, setContactPlaceholder] = useState('');

  const canAudit = user.permissions.includes('audit:view');
  const canConfig = user.permissions.includes('config:manage');

  async function loadAll() {
    try {
      const [nRes, aRes, cRes] = await Promise.all([
        apiRequest<{
          preferences: { in_app_enabled: number; email_adapter_enabled: number; sms_adapter_enabled: number };
          externalAdaptersStatus: { note: string };
        }>('/api/internal/notifications'),
        canAudit ? apiRequest<{ logs: AuditRow[] }>('/api/internal/audit-logs?limit=80') : Promise.resolve({ logs: [] }),
        apiRequest<{ configs: ConfigRow[] }>('/api/internal/configs'),
      ]);
      setPrefs({
        in_app_enabled: nRes.preferences.in_app_enabled === 1,
        email_adapter_enabled: nRes.preferences.email_adapter_enabled === 1,
        sms_adapter_enabled: nRes.preferences.sms_adapter_enabled === 1,
      });
      setExtNote(nRes.externalAdaptersStatus.note);
      setLogs(aRes.logs);
      setConfigs(cRes.configs);

      const letterCfg = cRes.configs.find((c) => c.key === 'letter_number_pattern')?.value as
        | { incomingPattern?: string; outgoingPattern?: string }
        | undefined;
      if (letterCfg) {
        setInPattern(letterCfg.incomingPattern || inPattern);
        setOutPattern(letterCfg.outgoingPattern || outPattern);
      }

      const orgCfg = cRes.configs.find((c) => c.key === 'organization_profile')?.value as
        | { addressPlaceholder?: string; contactPlaceholder?: string }
        | undefined;
      if (orgCfg) {
        setAddrPlaceholder(orgCfg.addressPlaceholder || '');
        setContactPlaceholder(orgCfg.contactPlaceholder || '');
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat konfigurasi.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function savePrefs() {
    try {
      await apiRequest('/api/internal/notifications/preferences', {
        method: 'PUT',
        body: prefs,
      });
      setFeedback({ type: 'ok', msg: 'Preferensi notifikasi berhasil disimpan.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan preferensi.' });
    }
  }

  async function saveLetterPatterns(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/internal/configs/letter_number_pattern', {
        method: 'PUT',
        body: {
          value: {
            incomingPattern: inPattern,
            outgoingPattern: outPattern,
            note: 'Dikonfigurasi melalui dashboard pengelola sistem.',
          },
        },
      });
      setFeedback({ type: 'ok', msg: 'Pola penomoran surat berhasil diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan pola nomor surat.' });
    }
  }

  async function saveOrgPlaceholders(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/internal/configs/organization_profile', {
        method: 'PUT',
        body: {
          value: {
            officialName: 'DPD 9 JEMBER',
            addressPlaceholder: addrPlaceholder,
            contactPlaceholder: contactPlaceholder,
            bankAccountPlaceholder: '[Nomor Rekening Resmi — Tetap Privat]',
          },
        },
      });
      setFeedback({ type: 'ok', msg: 'Informasi organisasi DPD 9 JEMBER diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan informasi organisasi.' });
    }
  }

  return (
    <div className="space-y-6">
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

      {/* Notification Preferences */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#182B59]" />
          Preferensi Notifikasi Internal &amp; Adapter Eksternal
        </h3>
        <p className="text-xs text-slate-600">{extNote}</p>
        <div className="flex flex-wrap gap-6 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={prefs.in_app_enabled}
              onChange={(e) => setPrefs((p) => ({ ...p, in_app_enabled: e.target.checked }))}
            />
            <span>Notifikasi Internal Aplikasi (Aktif)</span>
          </label>
          <label className="flex items-center gap-2 text-slate-500">
            <input
              type="checkbox"
              checked={prefs.email_adapter_enabled}
              onChange={(e) => setPrefs((p) => ({ ...p, email_adapter_enabled: e.target.checked }))}
            />
            <span>Adapter Email (Placeholder — Menunggu SMTP Resmi)</span>
          </label>
          <label className="flex items-center gap-2 text-slate-500">
            <input
              type="checkbox"
              checked={prefs.sms_adapter_enabled}
              onChange={(e) => setPrefs((p) => ({ ...p, sms_adapter_enabled: e.target.checked }))}
            />
            <span>Adapter SMS/WhatsApp (Placeholder — Menunggu Provider Resmi)</span>
          </label>
        </div>
        <button
          type="button"
          onClick={savePrefs}
          className="px-3.5 py-1.5 text-xs font-medium bg-[#182B59] text-white rounded hover:bg-[#112044]"
        >
          Simpan Preferensi
        </button>
      </div>

      {/* System Configurations */}
      {canConfig && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={saveLetterPatterns} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold">Konfigurasi Pola Penomoran Surat</h3>
            <p className="text-xs text-slate-500">
              Variabel tersedia: {'{NO}'}, {'{JENIS}'}, {'{UNIT}'}, {'{BLN_ROMAWI}'}, {'{BLN}'}, {'{THN}'}.
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">Pola Surat Masuk</label>
              <input
                type="text"
                value={inPattern}
                onChange={(e) => setInPattern(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pola Surat Keluar</label>
              <input
                type="text"
                value={outPattern}
                onChange={(e) => setOutPattern(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
            >
              Simpan Pola Nomor Surat
            </button>
          </form>

          <form onSubmit={saveOrgPlaceholders} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold">Profil Resmi &amp; Placeholder DPD 9 JEMBER</h3>
            <div>
              <label className="block text-xs font-medium mb-1">Alamat Sekretariat</label>
              <input
                type="text"
                value={addrPlaceholder}
                onChange={(e) => setAddrPlaceholder(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kontak Resmi</label>
              <input
                type="text"
                value={contactPlaceholder}
                onChange={(e) => setContactPlaceholder(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
            >
              Simpan Profil Organisasi
            </button>
          </form>
        </div>
      )}

      {/* Privacy & Retention Policy Display */}
      {configs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <h3 className="text-sm font-semibold">Ringkasan Kebijakan Privasi &amp; Retensi</h3>
          <p className="text-xs text-slate-600">
            {String(
              (configs.find((c) => c.key === 'privacy_retention_policy')?.value as { publicMemberDefault?: string })
                ?.publicMemberDefault ||
                'Semua data pribadi anggota bersifat non-publik secara default; hanya field publik yang diizinkan tampil di portal.'
            )}
          </p>
        </div>
      )}

      {/* Audit Log */}
      {canAudit && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#182B59]" />
            <h3 className="text-sm font-semibold">Log Audit Sistem (Append-Only)</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Waktu</th>
                  <th className="px-4 py-2.5 font-medium">Aktor</th>
                  <th className="px-4 py-2.5 font-medium">Aksi</th>
                  <th className="px-4 py-2.5 font-medium">Hasil</th>
                  <th className="px-4 py-2.5 font-medium">Ringkasan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap text-slate-500">
                      {formatTanggalWaktu(log.created_at, { showSeconds: true, showTimeZone: true })}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{log.actor_label}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-700">{log.action}</td>
                    <td className="px-4 py-2.5 capitalize">{log.outcome}</td>
                    <td className="px-4 py-2.5 text-slate-600">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
