import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FilePlus2, ImagePlus, Pencil, Plus, Settings2, Trash2, X, XCircle } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { formatTanggalWaktu, statusLabel } from '../../lib/format';
import type { AuthUser, OrganizationalUnit } from '../../shared/types';

interface ContentRow {
  id: number;
  content_type: 'berita' | 'publikasi' | 'kegiatan';
  title: string;
  slug: string;
  summary: string;
  body: string;
  category: string;
  unit_id: number;
  unit_name: string;
  visibility: 'publik' | 'internal';
  status: string;
  policy_mode_snapshot: string;
  event_start_at: string | null;
  event_location: string | null;
  attachment_id?: number | null;
  attachment_name?: string | null;
  photo_url?: string | null;
  author_username: string | null;
  created_at: string;
  is_dummy: number;
}

interface PolicyRow {
  id: number;
  scope_type: 'DPD' | 'DPC_DEFAULT' | 'DPC_UNIT';
  unit_id: number | null;
  unit_name: string | null;
  mode: 'direct' | 'approval';
  allowed_approver_roles: string[];
  dpc_authority: 'dpd_only' | 'dpd_or_dpc_designated';
}

interface Props {
  user: AuthUser;
}

const OFFICIAL_APPROVER_OPTIONS = [
  { code: 'ketua_dpd', label: 'Ketua DPD' },
  { code: 'wakil_ketua_dpd', label: 'Wakil Ketua DPD' },
  { code: 'sekretaris_dpd', label: 'Sekretaris DPD' },
] as const;

export function ContentPolicyPanel({ user }: Props) {
  const [subTab, setSubTab] = useState<'list' | 'policies'>('list');
  const [contents, setContents] = useState<ContentRow[]>([]);
  const [policies, setPolicies] = useState<PolicyRow[]>([]);
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create/Edit form
  const [editingContentId, setEditingContentId] = useState<number | null>(null);
  const [confirmDeleteContentId, setConfirmDeleteContentId] = useState<number | null>(null);
  const [cType, setCType] = useState<'berita' | 'publikasi' | 'kegiatan'>('berita');
  const [cTitle, setCTitle] = useState('');
  const [cSummary, setCSummary] = useState('');
  const [cBody, setCBody] = useState('');
  const [cCategory, setCCategory] = useState('Kegiatan Daerah');
  const [cUnitId, setCUnitId] = useState<number>(user.primaryUnitId || 1);
  const [cVisibility, setCVisibility] = useState<'publik' | 'internal'>('publik');
  const [cIntent, setCIntent] = useState<'keep' | 'publish' | 'draft'>('publish');
  const [cEventLoc, setCEventLoc] = useState('');
  const [cEventStart, setCEventStart] = useState('');
  const [cPhotoFile, setCPhotoFile] = useState<File | null>(null);
  const [cLocalPreviewUrl, setCLocalPreviewUrl] = useState<string | null>(null);
  const [cExistingAttachmentId, setCExistingAttachmentId] = useState<number | null>(null);
  const [cExistingAttachmentName, setCExistingAttachmentName] = useState<string | null>(null);
  const [cExistingPhotoUrl, setCExistingPhotoUrl] = useState<string | null>(null);
  const [cPhotoRemoved, setCPhotoRemoved] = useState(false);
  const [submittingContent, setSubmittingContent] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Custom per-DPC policy add form
  const [showAddUnitPolicy, setShowAddUnitPolicy] = useState(false);
  const [newPolicyUnitId, setNewPolicyUnitId] = useState<number>(0);
  const [newPolicyMode, setNewPolicyMode] = useState<'direct' | 'approval'>('approval');
  const [newPolicyRoles, setNewPolicyRoles] = useState<string[]>([
    'ketua_dpd',
    'wakil_ketua_dpd',
    'sekretaris_dpd',
  ]);
  const [newPolicyDpcAuth, setNewPolicyDpcAuth] = useState<'dpd_only' | 'dpd_or_dpc_designated'>('dpd_only');

  // History drawer
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [historyData, setHistoryData] = useState<{
    revisions: Array<{ revision_number: number; title: string; created_at: string; editor_username: string | null }>;
    approvals: Array<{
      action: string;
      actor_username: string | null;
      actor_role_code: string | null;
      decision_note: string | null;
      created_at: string;
    }>;
  } | null>(null);

  const canCreate = user.permissions.includes('content:create');
  const canUpdate = user.permissions.includes('content:update');
  const canDelete = user.permissions.includes('content:archive') || user.permissions.includes('content:update');
  const canApprove = user.permissions.includes('content:approve');
  const canManagePolicy = user.permissions.includes('policy:manage');

  async function loadAll() {
    try {
      const [cRes, pRes, uRes] = await Promise.all([
        apiRequest<{ contents: ContentRow[] }>('/api/internal/contents'),
        apiRequest<{ policies: PolicyRow[] }>('/api/internal/policies'),
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
      ]);
      setContents(cRes.contents);
      setPolicies(pRes.policies);
      setUnits(uRes.units);
      const dpcUnitsWithoutOverride = uRes.units.filter(
        (u) => u.unit_type === 'DPC' && !pRes.policies.some((p) => p.scope_type === 'DPC_UNIT' && p.unit_id === u.id)
      );
      if (dpcUnitsWithoutOverride.length > 0 && (newPolicyUnitId === 0 || !dpcUnitsWithoutOverride.some((u) => u.id === newPolicyUnitId))) {
        setNewPolicyUnitId(dpcUnitsWithoutOverride[0].id);
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat konten.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (!cPhotoFile) {
      setCLocalPreviewUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(cPhotoFile);
    setCLocalPreviewUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [cPhotoFile]);

  function resetContentForm() {
    setEditingContentId(null);
    setCType('berita');
    setCTitle('');
    setCSummary('');
    setCBody('');
    setCCategory('Kegiatan Daerah');
    setCUnitId(user.primaryUnitId || 1);
    setCVisibility('publik');
    setCIntent('publish');
    setCEventLoc('');
    setCEventStart('');
    setCPhotoFile(null);
    setCExistingAttachmentId(null);
    setCExistingAttachmentName(null);
    setCExistingPhotoUrl(null);
    setCPhotoRemoved(false);
    if (photoInputRef.current) photoInputRef.current.value = '';
    setShowCreate(false);
  }

  function startEditContent(c: ContentRow) {
    setEditingContentId(c.id);
    setCType(c.content_type);
    setCTitle(c.title);
    setCSummary(c.summary);
    setCBody(c.body || '');
    setCCategory(c.category);
    setCUnitId(c.unit_id);
    setCVisibility(c.visibility);
    setCIntent('keep');
    setCEventLoc(c.event_location || '');
    setCEventStart(c.event_start_at ? c.event_start_at.slice(0, 16) : '');
    setCPhotoFile(null);
    setCExistingAttachmentId(c.attachment_id ?? null);
    setCExistingAttachmentName(c.attachment_name ?? null);
    setCExistingPhotoUrl(c.photo_url ?? null);
    setCPhotoRemoved(false);
    if (photoInputRef.current) photoInputRef.current.value = '';
    setShowCreate(true);
    setConfirmDeleteContentId(null);
  }

  async function handleSubmitContent(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmittingContent(true);

    try {
      let attachmentId: number | null | undefined = undefined;
      if (cPhotoFile) {
        const fd = new FormData();
        fd.append('file', cPhotoFile);
        fd.append('module', 'content');
        fd.append('unit_id', String(cUnitId));
        fd.append('classification', cVisibility === 'publik' ? 'publik' : 'internal');
        const up = await apiRequest<{ id: number }>('/api/internal/files/upload', {
          method: 'POST',
          body: fd,
          isFormData: true,
        });
        attachmentId = up.id;
      } else if (cPhotoRemoved) {
        attachmentId = null;
      } else if (editingContentId !== null) {
        attachmentId = cExistingAttachmentId;
      }

      const bodyPayload = {
        content_type: cType,
        title: cTitle,
        summary: cSummary,
        body: cBody,
        category: cCategory,
        unit_id: cUnitId,
        visibility: cVisibility,
        intent: editingContentId !== null ? cIntent : cIntent === 'keep' ? 'publish' : cIntent,
        event_location: cType === 'kegiatan' ? cEventLoc || null : null,
        event_start_at: cType === 'kegiatan' ? cEventStart || null : null,
        attachment_id: attachmentId,
      };

      if (editingContentId !== null) {
        const res = await apiRequest<{ status: string }>(`/api/internal/contents/${editingContentId}`, {
          method: 'PUT',
          body: bodyPayload,
        });
        setFeedback({
          type: 'ok',
          msg: `Konten "${cTitle}" diperbarui (status saat ini: "${statusLabel(res.status)}").`,
        });
      } else {
        const res = await apiRequest<{ status: string; policyMode: string }>('/api/internal/contents', {
          method: 'POST',
          body: bodyPayload,
        });
        setFeedback({
          type: 'ok',
          msg:
            res.status === 'menunggu_persetujuan'
              ? 'Konten dikirim dan berstatus Menunggu Persetujuan sesuai kebijakan publikasi aktif.'
              : `Konten tersimpan dengan status "${statusLabel(res.status)}".`,
        });
      }
      resetContentForm();
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan konten.' });
    } finally {
      setSubmittingContent(false);
    }
  }

  async function handleDeleteContent(c: ContentRow) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/contents/${c.id}`, { method: 'DELETE' });
      setConfirmDeleteContentId(null);
      if (editingContentId === c.id) resetContentForm();
      if (historyId === c.id) setHistoryId(null);
      setFeedback({ type: 'ok', msg: `Konten "${c.title}" berhasil dihapus.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus konten.' });
    }
  }

  async function handleDecision(id: number, decision: 'setujui' | 'tolak' | 'tarik') {
    setFeedback(null);
    try {
      const res = await apiRequest<{ status: string }>(`/api/internal/contents/${id}/decision`, {
        method: 'POST',
        body: { decision, note: `Keputusan ${decision} melalui dashboard` },
      });
      setFeedback({ type: 'ok', msg: `Status konten diperbarui menjadi ${statusLabel(res.status)}.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memproses keputusan.' });
    }
  }

  async function openHistory(id: number) {
    setHistoryId(id);
    try {
      const res = await apiRequest<typeof historyData>(`/api/internal/contents/${id}/history`);
      setHistoryData(res);
    } catch {
      setHistoryData(null);
    }
  }

  async function savePolicy(
    scopeType: 'DPD' | 'DPC_DEFAULT' | 'DPC_UNIT',
    unitId: number | null,
    mode: 'direct' | 'approval',
    allowedRoles: string[],
    dpcAuthority: 'dpd_only' | 'dpd_or_dpc_designated'
  ) {
    setFeedback(null);
    try {
      await apiRequest('/api/internal/policies', {
        method: 'PUT',
        body: {
          scope_type: scopeType,
          unit_id: unitId,
          mode,
          allowed_approver_roles: allowedRoles,
          dpc_authority: dpcAuthority,
        },
      });
      setShowAddUnitPolicy(false);
      setFeedback({
        type: 'ok',
        msg: `Kebijakan publikasi ${scopeType} diperbarui ke mode "${mode === 'direct' ? 'Terbit Langsung' : 'Memerlukan Persetujuan'}". Berlaku untuk konten baru; konten yang sudah terbit tetap tayang.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui kebijakan.' });
    }
  }

  async function deleteCustomPolicy(policy: PolicyRow) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/policies/${policy.id}`, { method: 'DELETE' });
      setFeedback({
        type: 'ok',
        msg: `Kebijakan khusus unit ${policy.unit_name || `#${policy.unit_id}`} dihapus. Unit kembali mengikuti Kebijakan Default DPC.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus kebijakan khusus.' });
    }
  }

  const availableDpcForOverride = units.filter(
    (u) => u.unit_type === 'DPC' && !policies.some((p) => p.scope_type === 'DPC_UNIT' && p.unit_id === u.id)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setSubTab('list')}
            className={`px-3 py-1.5 text-xs font-medium rounded ${
              subTab === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Publikasi, Berita &amp; Kegiatan
          </button>
          <button
            type="button"
            onClick={() => setSubTab('policies')}
            className={`px-3 py-1.5 text-xs font-medium rounded ${
              subTab === 'policies' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Kebijakan Publikasi DPD &amp; DPC
          </button>
        </div>

        {subTab === 'list' && canCreate && (
          <button
            type="button"
            onClick={() => {
              if (showCreate) {
                resetContentForm();
              } else {
                setEditingContentId(null);
                setCIntent('publish');
                setShowCreate(true);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
          >
            <FilePlus2 className="w-4 h-4" />
            {showCreate ? 'Tutup Form' : 'Buat Konten / Kegiatan'}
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

      {subTab === 'list' && (
        <div className="space-y-6">
          {showCreate && (
            <form onSubmit={handleSubmitContent} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {editingContentId !== null
                    ? `Edit Konten: ${cTitle}`
                    : 'Buat Berita, Publikasi, atau Kegiatan'}
                </h3>
                {editingContentId !== null && (
                  <button type="button" onClick={resetContentForm} className="text-xs text-slate-600 hover:underline">
                    Batal Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Jenis Konten</label>
                  <select
                    value={cType}
                    onChange={(e) => setCType(e.target.value as typeof cType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="berita">Berita</option>
                    <option value="publikasi">Publikasi / Pengumuman</option>
                    <option value="kegiatan">Kegiatan / Acara</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Unit Pemilik</label>
                  <select
                    value={cUnitId}
                    onChange={(e) => setCUnitId(Number(e.target.value))}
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
                  <label className="block text-xs font-medium mb-1">Visibilitas</label>
                  <select
                    value={cVisibility}
                    onChange={(e) => setCVisibility(e.target.value as typeof cVisibility)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="publik">Publik (Portal Terbuka)</option>
                    <option value="internal">Internal Organisasi Saja</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Judul</label>
                  <input
                    type="text"
                    required
                    minLength={4}
                    aria-label="Judul konten"
                    value={cTitle}
                    onChange={(e) => setCTitle(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Kategori</label>
                  <input
                    type="text"
                    required
                    aria-label="Kategori konten"
                    value={cCategory}
                    onChange={(e) => setCCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {cType === 'kegiatan' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium mb-1">Waktu Kegiatan</label>
                    <input
                      type="datetime-local"
                      value={cEventStart}
                      onChange={(e) => setCEventStart(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Lokasi / Tautan Kegiatan</label>
                    <input
                      type="text"
                      value={cEventLoc}
                      onChange={(e) => setCEventLoc(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium mb-1">Ringkasan Singkat</label>
                <input
                  type="text"
                  required
                  minLength={10}
                  aria-label="Ringkasan singkat konten"
                  value={cSummary}
                  onChange={(e) => setCSummary(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Isi Lengkap</label>
                <textarea
                  rows={5}
                  required
                  minLength={15}
                  aria-label="Isi lengkap konten"
                  value={cBody}
                  onChange={(e) => setCBody(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="space-y-2 border border-slate-200 rounded-md p-4 bg-slate-50/70">
                <span className="block text-xs font-medium text-slate-800">
                  Foto Dokumentasi Kegiatan / Publikasi (JPG, PNG, WEBP · Maks 10 MB)
                </span>
                <p className="text-[11px] text-slate-500">
                  Foto pada konten berstatus Terbit dan Visibilitas Publik akan otomatis ditampilkan di Portal Publik.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      setCPhotoFile(file);
                      if (file) setCPhotoRemoved(false);
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-white text-slate-800 border border-slate-300 rounded-md hover:bg-slate-100"
                  >
                    <ImagePlus className="w-4 h-4 text-[#182B59]" />
                    {cPhotoFile || (!cPhotoRemoved && cExistingAttachmentName)
                      ? 'Ganti Foto Kegiatan'
                      : 'Pilih Foto Kegiatan'}
                  </button>
                  {(cPhotoFile || (!cPhotoRemoved && cExistingAttachmentName)) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCPhotoFile(null);
                        setCPhotoRemoved(true);
                        if (photoInputRef.current) photoInputRef.current.value = '';
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-xs text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Hapus Foto
                    </button>
                  )}
                </div>
                {(cLocalPreviewUrl || (!cPhotoRemoved && cExistingPhotoUrl)) && (
                  <div className="flex items-center gap-3 pt-1">
                    <img
                      src={cLocalPreviewUrl || cExistingPhotoUrl || ''}
                      alt="Pratinjau foto dokumentasi"
                      className="w-28 h-20 object-cover rounded border border-slate-300 bg-white"
                    />
                    <div className="text-xs text-slate-600">
                      <p className="font-medium text-slate-800">
                        {cPhotoFile ? cPhotoFile.name : cExistingAttachmentName || 'Foto terpasang'}
                      </p>
                      {cPhotoFile && (
                        <p className="font-mono text-[11px] text-slate-500">
                          {Math.max(1, Math.round(cPhotoFile.size / 1024))} KB
                        </p>
                      )}
                    </div>
                  </div>
                )}
                {!cLocalPreviewUrl && !cPhotoRemoved && !cExistingPhotoUrl && cExistingAttachmentId && cExistingAttachmentName && (
                  <div className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                    <span>Foto tersimpan: {cExistingAttachmentName}</span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedFile(`/api/internal/files/${cExistingAttachmentId}`, cExistingAttachmentName)
                      }
                      className="text-[#182B59] hover:underline"
                    >
                      Unduh Foto
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <select
                  aria-label="Aksi Pengiriman"
                  value={cIntent}
                  onChange={(e) => setCIntent(e.target.value as typeof cIntent)}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                >
                  {editingContentId !== null && (
                    <option value="keep">Pertahankan Status Saat Ini</option>
                  )}
                  <option value="publish">Ajukan / Terbitkan (Ikuti Kebijakan Aktif)</option>
                  <option value="draft">Simpan sebagai Draf</option>
                </select>
                <button
                  type="submit"
                  disabled={submittingContent}
                  className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
                >
                  {submittingContent
                    ? 'Menyimpan...'
                    : editingContentId !== null
                      ? 'Simpan Perubahan Konten'
                      : 'Simpan Konten'}
                </button>
                {editingContentId !== null && (
                  <button
                    type="button"
                    onClick={resetContentForm}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Batal
                  </button>
                )}
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {contents.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                Belum ada konten pada unit Anda.
              </div>
            ) : (
              contents.map((c) => (
                <div key={c.id} className="p-4 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      {c.photo_url && (
                        <img
                          src={c.photo_url}
                          alt={c.title}
                          referrerPolicy="no-referrer"
                          className="w-20 h-14 object-cover rounded border border-slate-200 shrink-0 bg-slate-100"
                        />
                      )}
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs text-slate-500">
                          <span className="uppercase font-medium text-slate-700">{c.content_type}</span> · {c.unit_name} ·{' '}
                          {c.visibility === 'publik' ? 'Publik' : 'Internal'} · Kebijakan saat dibuat:{' '}
                          {c.policy_mode_snapshot === 'approval' ? 'Persetujuan' : 'Langsung'}
                          {c.is_dummy === 1 ? ' · Contoh Demonstrasi' : ''}
                        </p>
                        <h4 className="font-semibold text-slate-900">{c.title}</h4>
                        <p className="text-xs text-slate-600">
                          Status: <strong>{statusLabel(c.status)}</strong> · Dibuat {formatTanggalWaktu(c.created_at)}
                          {c.attachment_name ? ` · Foto: ${c.attachment_name}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openHistory(c.id)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded hover:bg-slate-50"
                      >
                        Riwayat
                      </button>
                      {canUpdate && (
                        <button
                          type="button"
                          aria-label={`Edit konten ${c.title}`}
                          onClick={() => startEditContent(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                      )}
                      {canApprove && c.status === 'menunggu_persetujuan' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDecision(c.id, 'setujui')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Setujui &amp; Terbitkan
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecision(c.id, 'tolak')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-red-700 text-white rounded hover:bg-red-800"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Tolak
                          </button>
                        </>
                      )}
                      {c.status === 'terbit' && (
                        <button
                          type="button"
                          onClick={() => handleDecision(c.id, 'tarik')}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded hover:bg-slate-50"
                        >
                          Arsipkan
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          aria-label={`Hapus konten ${c.title}`}
                          onClick={() => setConfirmDeleteContentId(c.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-red-200 text-red-700 rounded hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>

                  {confirmDeleteContentId === c.id && (
                    <div className="bg-red-50 border border-red-200 rounded p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-red-900">
                        Hapus permanen konten <strong>{c.title}</strong> beserta riwayat revisi dan persetujuannya?
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Konfirmasi hapus konten ${c.title}`}
                          onClick={() => handleDeleteContent(c)}
                          className="px-3 py-1.5 bg-red-700 text-white font-medium rounded hover:bg-red-800"
                        >
                          Ya, Hapus Konten
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteContentId(null)}
                          className="px-3 py-1.5 bg-white border border-slate-300 rounded"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {historyId && historyData && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">Riwayat Revisi &amp; Persetujuan Konten #{historyId}</h4>
                <button type="button" onClick={() => setHistoryId(null)} className="text-xs text-slate-500 hover:underline">
                  Tutup
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="font-semibold mb-1.5">Revisi</p>
                  {historyData.revisions.map((r) => (
                    <p key={r.revision_number} className="text-slate-600 py-1 border-b border-slate-100">
                      Rev {r.revision_number}: {r.title} ({formatTanggalWaktu(r.created_at)})
                    </p>
                  ))}
                </div>
                <div>
                  <p className="font-semibold mb-1.5">Keputusan Alur Publikasi</p>
                  {historyData.approvals.map((a, idx) => (
                    <p key={idx} className="text-slate-600 py-1 border-b border-slate-100">
                      {a.action.toUpperCase()} oleh {a.actor_username || 'sistem'} ({a.actor_role_code || '-'}) ·{' '}
                      {a.decision_note || ''}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'policies' && (
        <div className="space-y-4">
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-700">
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">Aturan Kebijakan Publikasi yang Dapat Dikonfigurasi</p>
              <p>
                Publikasi dapat diatur sebagai Terbit Langsung atau Memerlukan Persetujuan. Bila persetujuan diaktifkan, cukup persetujuan salah satu pejabat DPD yang dipilih (Ketua DPD, Wakil Ketua DPD, atau Sekretaris DPD). Perubahan kebijakan hanya berlaku untuk pengajuan baru dan tidak menarik konten yang sudah tayang.
              </p>
            </div>
            {canManagePolicy && availableDpcForOverride.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAddUnitPolicy((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#182B59] text-white font-medium rounded-md hover:bg-[#112044] whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {showAddUnitPolicy ? 'Tutup Form' : 'Tambah Kebijakan Khusus DPC'}
              </button>
            )}
          </div>

          {showAddUnitPolicy && canManagePolicy && availableDpcForOverride.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Tambah Kebijakan Khusus Unit DPC</h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
                <div>
                  <label className="block text-xs font-medium mb-1">Unit DPC</label>
                  <select
                    aria-label="Pilih unit DPC untuk kebijakan khusus"
                    value={newPolicyUnitId}
                    onChange={(e) => setNewPolicyUnitId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {availableDpcForOverride.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Mode Publikasi</label>
                  <select
                    value={newPolicyMode}
                    onChange={(e) => setNewPolicyMode(e.target.value as 'direct' | 'approval')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="direct">Langsung Terbit</option>
                    <option value="approval">Memerlukan Persetujuan Pejabat</option>
                  </select>
                </div>
                <div>
                  <span className="block text-xs font-medium mb-1">Pejabat Berwenang</span>
                  <div className="space-y-1 pt-1">
                    {OFFICIAL_APPROVER_OPTIONS.map((opt) => (
                      <label key={opt.code} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={newPolicyRoles.includes(opt.code)}
                          onChange={(e) => {
                            if (e.target.checked) setNewPolicyRoles((prev) => [...prev, opt.code]);
                            else if (newPolicyRoles.length > 1)
                              setNewPolicyRoles((prev) => prev.filter((x) => x !== opt.code));
                          }}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Otoritas DPC</label>
                  <select
                    value={newPolicyDpcAuth}
                    onChange={(e) => setNewPolicyDpcAuth(e.target.value as typeof newPolicyDpcAuth)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="dpd_only">Hanya Pejabat DPD</option>
                    <option value="dpd_or_dpc_designated">Pejabat DPD / Pengurus DPC Tertunjuk</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => savePolicy('DPC_UNIT', newPolicyUnitId, newPolicyMode, newPolicyRoles, newPolicyDpcAuth)}
                  className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                >
                  Simpan Kebijakan Khusus DPC
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddUnitPolicy(false)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Batal
                </button>
              </div>
            </div>
          )}

          {policies.map((p) => (
            <PolicyEditorCard
              key={p.id}
              policy={p}
              canManage={canManagePolicy}
              onSave={(mode, roles, dpcAuth) => savePolicy(p.scope_type, p.unit_id, mode, roles, dpcAuth)}
              onDelete={p.scope_type === 'DPC_UNIT' ? () => deleteCustomPolicy(p) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PolicyEditorCard({
  policy,
  canManage,
  onSave,
  onDelete,
}: {
  policy: PolicyRow;
  canManage: boolean;
  onSave: (
    mode: 'direct' | 'approval',
    roles: string[],
    dpcAuthority: 'dpd_only' | 'dpd_or_dpc_designated'
  ) => void;
  onDelete?: () => void;
}) {
  const [mode, setMode] = useState<'direct' | 'approval'>(policy.mode);
  const [roles, setRoles] = useState<string[]>(policy.allowed_approver_roles);
  const [dpcAuthority, setDpcAuthority] = useState<'dpd_only' | 'dpd_or_dpc_designated'>(policy.dpc_authority);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setMode(policy.mode);
    setRoles(policy.allowed_approver_roles);
    setDpcAuthority(policy.dpc_authority);
  }, [policy.id, policy.mode, policy.allowed_approver_roles, policy.dpc_authority]);

  const label =
    policy.scope_type === 'DPD'
      ? 'Kebijakan Publikasi Tingkat DPD 9 JEMBER'
      : policy.scope_type === 'DPC_DEFAULT'
        ? 'Kebijakan Default Publikasi Konten DPC'
        : `Kebijakan Khusus Unit: ${policy.unit_name}`;

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Settings2 className="w-4 h-4 text-[#182B59]" />
          <h3 className="text-sm font-semibold text-slate-900">{label}</h3>
        </div>
        {canManage && onDelete && (
          <button
            type="button"
            aria-label={`Hapus kebijakan ${policy.unit_name || policy.id}`}
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-red-200 text-red-700 rounded hover:bg-red-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Hapus Kebijakan Khusus
          </button>
        )}
      </div>

      {confirmDelete && onDelete && (
        <div className="bg-red-50 border border-red-200 rounded p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-red-900">
            Hapus kebijakan khusus <strong>{policy.unit_name}</strong> agar kembali mengikuti Kebijakan Default DPC?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={`Konfirmasi hapus kebijakan ${policy.unit_name || policy.id}`}
              onClick={() => {
                setConfirmDelete(false);
                onDelete();
              }}
              className="px-3 py-1 bg-red-700 text-white rounded hover:bg-red-800"
            >
              Ya, Hapus Kebijakan
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="px-3 py-1 bg-white border border-slate-300 rounded"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
        <div>
          <label className="block text-xs font-medium mb-1">Mode Publikasi Konten Baru</label>
          <select
            disabled={!canManage}
            value={mode}
            onChange={(e) => setMode(e.target.value as 'direct' | 'approval')}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          >
            <option value="direct">Langsung Terbit</option>
            <option value="approval">Memerlukan Persetujuan Pejabat</option>
          </select>
        </div>

        <div>
          <span className="block text-xs font-medium mb-1">Pejabat yang Berwenang Menyetujui (Salah Satu)</span>
          <div className="space-y-1 pt-1">
            {OFFICIAL_APPROVER_OPTIONS.map((opt) => (
              <label key={opt.code} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!canManage}
                  checked={roles.includes(opt.code)}
                  onChange={(e) => {
                    if (e.target.checked) setRoles((prev) => [...prev, opt.code]);
                    else if (roles.length > 1) setRoles((prev) => prev.filter((x) => x !== opt.code));
                  }}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        {policy.scope_type !== 'DPD' && (
          <div>
            <label className="block text-xs font-medium mb-1">Otoritas Persetujuan Konten DPC</label>
            <select
              disabled={!canManage}
              value={dpcAuthority}
              onChange={(e) => setDpcAuthority(e.target.value as typeof dpcAuthority)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            >
              <option value="dpd_only">Hanya Pejabat DPD yang Ditetapkan</option>
              <option value="dpd_or_dpc_designated">Pejabat DPD atau Pengurus DPC Tertunjuk</option>
            </select>
          </div>
        )}
      </div>

      {canManage && (
        <button
          type="button"
          onClick={() => onSave(mode, roles, dpcAuthority)}
          className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
        >
          Simpan Kebijakan {policy.scope_type}
        </button>
      )}
    </div>
  );
}
