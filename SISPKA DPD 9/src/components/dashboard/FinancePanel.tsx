import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { formatRupiah, formatTanggal, statusLabel } from '../../lib/format';
import type { AuthUser, OrganizationalUnit } from '../../shared/types';

interface TxRow {
  id: number;
  unit_id: number;
  unit_name: string;
  tx_type: 'pemasukan' | 'pengeluaran';
  category_id: number;
  category_name: string;
  funding_source_id: number;
  funding_source_name: string;
  amount: number;
  tx_date: string;
  description: string;
  receipt_attachment_id: number | null;
  receipt_filename: string | null;
  approval_status: 'tercatat' | 'disetujui_publik';
  is_dummy: number;
}

interface MetaCategory {
  id: number;
  name: string;
  tx_type: 'pemasukan' | 'pengeluaran';
}

interface MetaSource {
  id: number;
  name: string;
}

interface Props {
  user: AuthUser;
}

export function FinancePanel({ user }: Props) {
  const [transactions, setTransactions] = useState<TxRow[]>([]);
  const [summary, setSummary] = useState({ totalIncome: 0, totalExpense: 0, balance: 0, transactionCount: 0 });
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [categories, setCategories] = useState<MetaCategory[]>([]);
  const [sources, setSources] = useState<MetaSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Filters
  const [unitId, setUnitId] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('2026');

  // Create Form
  const [fUnitId, setFUnitId] = useState<number>(user.primaryUnitId || 1);
  const [fType, setFType] = useState<'pemasukan' | 'pengeluaran'>('pemasukan');
  const [fCatId, setFCatId] = useState<number>(0);
  const [fSourceId, setFSourceId] = useState<number>(0);
  const [fAmount, setFAmount] = useState('');
  const [fDate, setFDate] = useState(new Date().toISOString().slice(0, 10));
  const [fDesc, setFDesc] = useState('');
  const [fReceiptFile, setFReceiptFile] = useState<File | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const [fDummy, setFDummy] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Edit Form & Inline Delete Confirmation
  const [editingTxId, setEditingTxId] = useState<number | null>(null);
  const [editUnitId, setEditUnitId] = useState<number>(1);
  const [editType, setEditType] = useState<'pemasukan' | 'pengeluaran'>('pemasukan');
  const [editCatId, setEditCatId] = useState<number>(0);
  const [editSourceId, setEditSourceId] = useState<number>(0);
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editDummy, setEditDummy] = useState(false);
  const [editExistingReceiptName, setEditExistingReceiptName] = useState<string | null>(null);
  const [editRemoveReceipt, setEditRemoveReceipt] = useState(false);
  const [editReceiptFile, setEditReceiptFile] = useState<File | null>(null);
  const editReceiptInputRef = useRef<HTMLInputElement | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteTxId, setConfirmDeleteTxId] = useState<number | null>(null);
  const [deletingTxId, setDeletingTxId] = useState<number | null>(null);

  const canCreate = user.permissions.includes('finance:create');
  const canApprovePublic = user.permissions.includes('finance:approve_public');
  const canExport = user.permissions.includes('finance:export');

  const hasGlobalFinanceModifyRole = user.roles.some((r) =>
    ['superadmin', 'ketua_dpd', 'bendahara_dpd'].includes(r.roleCode)
  );
  const dpcFinanceModifyUnitIds = user.roles
    .filter((r) => ['ketua_dpc', 'bendahara_dpc'].includes(r.roleCode) && r.unitId !== null)
    .map((r) => r.unitId as number);
  const ketuaDpcUnitIds = user.roles
    .filter((r) => r.roleCode === 'ketua_dpc' && r.unitId !== null)
    .map((r) => r.unitId as number);

  function canModifyTx(txUnitId: number, action: 'update' | 'delete') {
    const requiredPerm = action === 'update' ? 'finance:update' : 'finance:delete';
    if (!user.permissions.includes(requiredPerm)) return false;
    if (hasGlobalFinanceModifyRole) return true;
    return dpcFinanceModifyUnitIds.includes(txUnitId);
  }

  function canApproveTx(txUnitId: number) {
    if (!canApprovePublic) return false;
    if (hasGlobalFinanceModifyRole) return true;
    return ketuaDpcUnitIds.includes(txUnitId);
  }

  const editableUnits = units.filter(
    (u) => hasGlobalFinanceModifyRole || dpcFinanceModifyUnitIds.includes(u.id)
  );

  async function loadMetaAndList() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (unitId) qs.set('unitId', unitId);
      if (month) qs.set('month', month);
      if (year) qs.set('year', year);

      const [txRes, metaRes, uRes] = await Promise.all([
        apiRequest<{ transactions: TxRow[]; summary: typeof summary }>(
          `/api/internal/finance/transactions?${qs.toString()}`
        ),
        apiRequest<{ categories: MetaCategory[]; fundingSources: MetaSource[] }>('/api/internal/finance/meta'),
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
      ]);
      setTransactions(txRes.transactions);
      setSummary(txRes.summary);
      setCategories(metaRes.categories);
      setSources(metaRes.fundingSources);
      setUnits(uRes.units);
      if (fSourceId === 0 && metaRes.fundingSources.length > 0) {
        setFSourceId(metaRes.fundingSources[0].id);
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat transaksi.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMetaAndList();
  }, [unitId, month, year]);

  const matchingCategories = categories.filter((c) => c.tx_type === fType);
  useEffect(() => {
    if (matchingCategories.length > 0 && !matchingCategories.some((c) => c.id === fCatId)) {
      setFCatId(matchingCategories[0].id);
    }
  }, [fType, categories]);

  const matchingEditCategories = categories.filter((c) => c.tx_type === editType);

  async function handleCreateTx(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      let receiptAttachmentId: number | null = null;
      if (fReceiptFile) {
        const fd = new FormData();
        fd.append('file', fReceiptFile);
        fd.append('module', 'finance');
        fd.append('unit_id', String(fUnitId));
        fd.append('classification', 'terbatas');
        const upRes = await apiRequest<{ id: number }>('/api/internal/files/upload', {
          method: 'POST',
          body: fd,
          isFormData: true,
        });
        receiptAttachmentId = upRes.id;
      }

      await apiRequest('/api/internal/finance/transactions', {
        method: 'POST',
        body: {
          unit_id: fUnitId,
          tx_type: fType,
          category_id: fCatId,
          funding_source_id: fSourceId,
          amount: Number(fAmount),
          tx_date: fDate,
          description: fDesc,
          receipt_attachment_id: receiptAttachmentId,
          is_dummy: fDummy,
        },
      });
      setFAmount('');
      setFDesc('');
      setFReceiptFile(null);
      if (receiptInputRef.current) receiptInputRef.current.value = '';
      setShowCreate(false);
      setFeedback({ type: 'ok', msg: 'Transaksi keuangan berhasil dicatat.' });
      await loadMetaAndList();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mencatat transaksi.' });
    } finally {
      setSubmitting(false);
    }
  }

  function openEditTx(tx: TxRow) {
    setFeedback(null);
    setShowCreate(false);
    setConfirmDeleteTxId(null);
    setEditingTxId(tx.id);
    setEditUnitId(tx.unit_id);
    setEditType(tx.tx_type);
    setEditCatId(tx.category_id);
    setEditSourceId(tx.funding_source_id);
    setEditAmount(String(tx.amount));
    setEditDate(tx.tx_date);
    setEditDesc(tx.description);
    setEditDummy(tx.is_dummy === 1);
    setEditExistingReceiptName(tx.receipt_filename);
    setEditRemoveReceipt(false);
    setEditReceiptFile(null);
    if (editReceiptInputRef.current) editReceiptInputRef.current.value = '';
  }

  function cancelEditTx() {
    setEditingTxId(null);
    setEditReceiptFile(null);
    setEditRemoveReceipt(false);
    if (editReceiptInputRef.current) editReceiptInputRef.current.value = '';
  }

  async function handleUpdateTx(e: React.FormEvent) {
    e.preventDefault();
    if (editingTxId === null) return;
    setSavingEdit(true);
    setFeedback(null);
    try {
      let nextReceiptId: number | undefined;
      if (editReceiptFile) {
        const fd = new FormData();
        fd.append('file', editReceiptFile);
        fd.append('module', 'finance');
        fd.append('unit_id', String(editUnitId));
        fd.append('classification', 'terbatas');
        const upRes = await apiRequest<{ id: number }>('/api/internal/files/upload', {
          method: 'POST',
          body: fd,
          isFormData: true,
        });
        nextReceiptId = upRes.id;
      }

      await apiRequest(`/api/internal/finance/transactions/${editingTxId}`, {
        method: 'PUT',
        body: {
          unit_id: editUnitId,
          tx_type: editType,
          category_id: editCatId,
          funding_source_id: editSourceId,
          amount: Number(editAmount),
          tx_date: editDate,
          description: editDesc,
          is_dummy: editDummy,
          ...(nextReceiptId !== undefined ? { receipt_attachment_id: nextReceiptId } : {}),
          remove_receipt: editRemoveReceipt && !editReceiptFile,
        },
      });

      const savedId = editingTxId;
      cancelEditTx();
      setFeedback({ type: 'ok', msg: `Transaksi keuangan #${savedId} berhasil diperbarui.` });
      await loadMetaAndList();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui transaksi.' });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteTx(txId: number) {
    setDeletingTxId(txId);
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/finance/transactions/${txId}`, {
        method: 'DELETE',
      });
      if (editingTxId === txId) {
        cancelEditTx();
      }
      setConfirmDeleteTxId(null);
      setFeedback({ type: 'ok', msg: `Transaksi keuangan #${txId} berhasil dihapus.` });
      await loadMetaAndList();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus transaksi.' });
    } finally {
      setDeletingTxId(null);
    }
  }

  async function handleTogglePublicApproval(tx: TxRow) {
    const next = tx.approval_status === 'disetujui_publik' ? 'tercatat' : 'disetujui_publik';
    try {
      await apiRequest(`/api/internal/finance/transactions/${tx.id}/approve-public`, {
        method: 'PATCH',
        body: { approval_status: next },
      });
      setFeedback({ type: 'ok', msg: `Status publikasi transaksi #${tx.id} diperbarui.` });
      await loadMetaAndList();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui status.' });
    }
  }

  async function handleExport(format: 'xlsx' | 'pdf') {
    const qs = new URLSearchParams();
    if (unitId) qs.set('unitId', unitId);
    if (month) qs.set('month', month);
    if (year) qs.set('year', year);
    try {
      await downloadProtectedFile(
        `/api/internal/finance/export/${format}?${qs.toString()}`,
        `laporan-keuangan-dpd9-jember.${format}`
      );
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengunduh laporan.' });
    }
  }

  const showActionsCol = transactions.some(
    (tx) => canModifyTx(tx.unit_id, 'update') || canModifyTx(tx.unit_id, 'delete')
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Keuangan DPD &amp; DPC</h2>
          <p className="text-xs text-slate-600">
            Pencatatan pemasukan, pengeluaran, bukti transaksi privat, filter bulan/tahun, serta ekspor PDF dan Excel.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <>
              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 bg-white rounded-md hover:bg-slate-50"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                Ekspor Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 bg-white rounded-md hover:bg-slate-50"
              >
                <Download className="w-4 h-4 text-red-700" />
                Ekspor PDF
              </button>
            </>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                setEditingTxId(null);
                setShowCreate((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
            >
              <Plus className="w-4 h-4" />
              {showCreate ? 'Tutup Form' : 'Catat Transaksi'}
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

      {/* Filters + Summary */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Filter Unit"
          value={unitId}
          onChange={(e) => setUnitId(e.target.value)}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
        >
          <option value="">Semua Unit dalam Cakupan</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter Bulan"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
        >
          <option value="">Semua Bulan</option>
          {['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'].map((m, idx) => (
            <option key={m} value={idx + 1}>
              {m}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter Tahun"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
        >
          <option value="">Semua Tahun</option>
          <option value="2026">2026</option>
          <option value="2025">2025</option>
          <option value="2027">2027</option>
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">Total Pemasukan</p>
          <p className="font-mono text-xl font-semibold text-emerald-700 tabular-nums">
            {formatRupiah(summary.totalIncome)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">Total Pengeluaran</p>
          <p className="font-mono text-xl font-semibold text-red-700 tabular-nums">
            {formatRupiah(summary.totalExpense)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-1">
          <p className="text-xs text-slate-500">Saldo Berjalan</p>
          <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatRupiah(summary.balance)}
          </p>
        </div>
      </div>

      {showCreate && canCreate && (
        <form onSubmit={handleCreateTx} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-semibold">Catat Transaksi Keuangan Baru</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Unit</label>
              <select
                value={fUnitId}
                onChange={(e) => setFUnitId(Number(e.target.value))}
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
              <label className="block text-xs font-medium mb-1">Jenis Transaksi</label>
              <select
                value={fType}
                onChange={(e) => setFType(e.target.value as 'pemasukan' | 'pengeluaran')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value="pemasukan">Pemasukan</option>
                <option value="pengeluaran">Pengeluaran</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Kategori</label>
              <select
                value={fCatId}
                onChange={(e) => setFCatId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {matchingCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name.replace(/\s*\(Placeholder\)\s*/gi, ' ').trim()}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Sumber Dana</label>
              <select
                value={fSourceId}
                onChange={(e) => setFSourceId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name.replace(/\s*\(Placeholder\)\s*/gi, ' ').trim()}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nominal (IDR)</label>
              <input
                type="number"
                required
                min={1}
                step={1}
                value={fAmount}
                onChange={(e) => setFAmount(e.target.value)}
                placeholder="150000"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Keterangan Transaksi</label>
            <input
              type="text"
              required
              minLength={4}
              value={fDesc}
              onChange={(e) => setFDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">
                Bukti Transaksi (PDF, JPG, PNG, WEBP · Maks 10 MB)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp"
                  onChange={(e) => setFReceiptFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => receiptInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-800 border border-slate-300 rounded-md hover:bg-slate-200"
                >
                  <Upload className="w-4 h-4 text-[#182B59]" />
                  {fReceiptFile ? 'Ganti Bukti Transaksi' : 'Pilih Bukti Transaksi'}
                </button>
                {fReceiptFile && (
                  <span className="inline-flex items-center gap-2 px-2.5 py-1 text-xs bg-blue-50 text-slate-800 border border-blue-200 rounded-md">
                    <span className="truncate max-w-[220px]">{fReceiptFile.name}</span>
                    <span className="text-slate-500 font-mono">
                      ({Math.max(1, Math.round(fReceiptFile.size / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      aria-label="Hapus bukti transaksi"
                      onClick={() => {
                        setFReceiptFile(null);
                        if (receiptInputRef.current) receiptInputRef.current.value = '';
                      }}
                      className="text-red-700 hover:text-red-900"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={fDummy} onChange={(e) => setFDummy(e.target.checked)} />
              <span>Tandai sebagai data contoh (dummy)</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
          >
            {submitting ? 'Menyimpan...' : 'Simpan Transaksi'}
          </button>
        </form>
      )}

      {editingTxId !== null && (
        <form onSubmit={handleUpdateTx} className="bg-white border border-sky-300 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Edit Transaksi Keuangan #{editingTxId}</h3>
            <button
              type="button"
              onClick={cancelEditTx}
              className="text-xs text-slate-600 hover:text-slate-900 underline"
            >
              Batal Edit
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="edit-tx-unit" className="block text-xs font-medium mb-1">Unit</label>
              <select
                id="edit-tx-unit"
                value={editUnitId}
                onChange={(e) => setEditUnitId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {(editableUnits.length > 0 ? editableUnits : units).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="edit-tx-type" className="block text-xs font-medium mb-1">Jenis Transaksi</label>
              <select
                id="edit-tx-type"
                value={editType}
                onChange={(e) => {
                  const nextType = e.target.value as 'pemasukan' | 'pengeluaran';
                  setEditType(nextType);
                  const nextMatching = categories.filter((c) => c.tx_type === nextType);
                  if (nextMatching.length > 0 && !nextMatching.some((c) => c.id === editCatId)) {
                    setEditCatId(nextMatching[0].id);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value="pemasukan">Pemasukan</option>
                <option value="pengeluaran">Pengeluaran</option>
              </select>
            </div>
            <div>
              <label htmlFor="edit-tx-date" className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                id="edit-tx-date"
                type="date"
                required
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="edit-tx-category" className="block text-xs font-medium mb-1">Kategori</label>
              <select
                id="edit-tx-category"
                value={editCatId}
                onChange={(e) => setEditCatId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {matchingEditCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name.replace(/\s*\(Placeholder\)\s*/gi, ' ').trim()}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="edit-tx-source" className="block text-xs font-medium mb-1">Sumber Dana</label>
              <select
                id="edit-tx-source"
                value={editSourceId}
                onChange={(e) => setEditSourceId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name.replace(/\s*\(Placeholder\)\s*/gi, ' ').trim()}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="edit-tx-amount" className="block text-xs font-medium mb-1">Nominal (IDR)</label>
              <input
                id="edit-tx-amount"
                type="number"
                required
                min={1}
                step={1}
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label htmlFor="edit-tx-desc" className="block text-xs font-medium mb-1">Keterangan Transaksi</label>
            <input
              id="edit-tx-desc"
              type="text"
              required
              minLength={4}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">
                Perbarui Bukti Transaksi (Opsional · PDF, JPG, PNG, WEBP)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={editReceiptInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setEditReceiptFile(file);
                    if (file) setEditRemoveReceipt(false);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => editReceiptInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-800 border border-slate-300 rounded-md hover:bg-slate-200"
                >
                  <Upload className="w-4 h-4 text-[#182B59]" />
                  {editReceiptFile ? 'Ganti Berkas Pilihan' : 'Unggah Bukti Baru'}
                </button>
                {editReceiptFile && (
                  <span className="inline-flex items-center gap-2 px-2.5 py-1 text-xs bg-blue-50 text-slate-800 border border-blue-200 rounded-md">
                    <span className="truncate max-w-[220px]">{editReceiptFile.name}</span>
                    <button
                      type="button"
                      aria-label="Batalkan berkas bukti baru"
                      onClick={() => {
                        setEditReceiptFile(null);
                        if (editReceiptInputRef.current) editReceiptInputRef.current.value = '';
                      }}
                      className="text-red-700 hover:text-red-900"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
                {!editReceiptFile && editExistingReceiptName && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={editRemoveReceipt}
                      onChange={(e) => setEditRemoveReceipt(e.target.checked)}
                    />
                    <span>Hapus lampiran saat ini ({editExistingReceiptName})</span>
                  </label>
                )}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={editDummy} onChange={(e) => setEditDummy(e.target.checked)} />
              <span>Tandai sebagai data contoh (dummy)</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingEdit}
              className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
            >
              {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
            <button
              type="button"
              onClick={cancelEditTx}
              className="px-4 py-2 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded-md hover:bg-slate-50"
            >
              Batal
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Memuat ledger transaksi...</div>
        ) : transactions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            Tidak ada transaksi pada filter yang dipilih.
          </div>
        ) : (
          <>
            {/* Mobile card layout */}
            <div className="md:hidden divide-y divide-slate-200">
              {transactions.map((tx) => {
                const allowUpdate = canModifyTx(tx.unit_id, 'update');
                const allowDelete = canModifyTx(tx.unit_id, 'delete');
                return (
                  <div key={tx.id} className="p-4 space-y-2 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs text-slate-500">
                          {formatTanggal(tx.tx_date)} · {tx.unit_name}
                        </p>
                        <p className="font-semibold text-slate-900 mt-0.5">
                          {tx.category_name.replace(/\s*\(Placeholder\)\s*/gi, ' ').trim()}
                          {tx.is_dummy === 1 && <span className="ml-1.5 text-xs text-amber-700">(Contoh)</span>}
                        </p>
                      </div>
                      <p
                        className={`font-mono tabular-nums font-semibold whitespace-nowrap ${
                          tx.tx_type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {tx.tx_type === 'pemasukan' ? '+' : '-'} {formatRupiah(tx.amount)}
                      </p>
                    </div>
                    <p className="text-xs text-slate-600">{tx.description}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      {tx.receipt_attachment_id ? (
                        <button
                          type="button"
                          onClick={() =>
                            downloadProtectedFile(
                              `/api/internal/files/${tx.receipt_attachment_id}`,
                              tx.receipt_filename || 'bukti-transaksi'
                            )
                          }
                          className="text-[#182B59] hover:underline"
                        >
                          Unduh Bukti
                        </button>
                      ) : (
                        <span className="text-slate-400">Tanpa lampiran</span>
                      )}
                      {canApproveTx(tx.unit_id) ? (
                        <button
                          type="button"
                          onClick={() => handleTogglePublicApproval(tx)}
                          className="text-[#182B59] hover:underline"
                        >
                          {statusLabel(tx.approval_status)} (Ubah)
                        </button>
                      ) : (
                        <span className="text-slate-600">{statusLabel(tx.approval_status)}</span>
                      )}
                    </div>

                    {(allowUpdate || allowDelete) && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        {allowUpdate && (
                          <button
                            type="button"
                            aria-label={`Edit transaksi ${tx.id}`}
                            onClick={() => openEditTx(tx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                        {allowDelete && confirmDeleteTxId !== tx.id && (
                          <button
                            type="button"
                            aria-label={`Hapus transaksi ${tx.id}`}
                            onClick={() => setConfirmDeleteTxId(tx.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus
                          </button>
                        )}
                        {allowDelete && confirmDeleteTxId === tx.id && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingTxId === tx.id}
                              onClick={() => handleDeleteTx(tx.id)}
                              className="px-2.5 py-1.5 text-xs font-medium bg-red-700 text-white rounded hover:bg-red-800 disabled:opacity-60"
                            >
                              {deletingTxId === tx.id ? 'Menghapus...' : 'Ya, Hapus'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTxId(null)}
                              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
                            >
                              Batal
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop table layout */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[740px] text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-medium">Tanggal</th>
                    <th className="px-4 py-3 font-medium">Unit</th>
                    <th className="px-4 py-3 font-medium">Kategori &amp; Keterangan</th>
                    <th className="px-4 py-3 font-medium text-right">Nominal</th>
                    <th className="px-4 py-3 font-medium">Bukti</th>
                    <th className="px-4 py-3 font-medium">Status Publik</th>
                    {showActionsCol && <th className="px-4 py-3 font-medium text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {transactions.map((tx) => {
                    const allowUpdate = canModifyTx(tx.unit_id, 'update');
                    const allowDelete = canModifyTx(tx.unit_id, 'delete');
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {formatTanggal(tx.tx_date)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">{tx.unit_name}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">
                            {tx.category_name.replace(/\s*\(Placeholder\)\s*/gi, ' ').trim()}
                            {tx.is_dummy === 1 && <span className="ml-2 text-xs text-amber-700">(Contoh)</span>}
                          </p>
                          <p className="text-xs text-slate-600">{tx.description}</p>
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            tx.tx_type === 'pemasukan' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {tx.tx_type === 'pemasukan' ? '+' : '-'} {formatRupiah(tx.amount)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {tx.receipt_attachment_id ? (
                            <button
                              type="button"
                              onClick={() =>
                                downloadProtectedFile(
                                  `/api/internal/files/${tx.receipt_attachment_id}`,
                                  tx.receipt_filename || 'bukti-transaksi'
                                )
                              }
                              className="text-[#182B59] hover:underline"
                            >
                              Unduh Bukti
                            </button>
                          ) : (
                            <span className="text-slate-400">Tidak ada</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {canApproveTx(tx.unit_id) ? (
                            <button
                              type="button"
                              onClick={() => handleTogglePublicApproval(tx)}
                              className="text-[#182B59] hover:underline"
                            >
                              {statusLabel(tx.approval_status)} (Ubah)
                            </button>
                          ) : (
                            <span>{statusLabel(tx.approval_status)}</span>
                          )}
                        </td>
                        {showActionsCol && (
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {allowUpdate || allowDelete ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {allowUpdate && (
                                  <button
                                    type="button"
                                    aria-label={`Edit transaksi ${tx.id}`}
                                    onClick={() => openEditTx(tx)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-100"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Edit
                                  </button>
                                )}
                                {allowDelete && confirmDeleteTxId !== tx.id && (
                                  <button
                                    type="button"
                                    aria-label={`Hapus transaksi ${tx.id}`}
                                    onClick={() => setConfirmDeleteTxId(tx.id)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-red-200 bg-red-50 text-red-700 rounded hover:bg-red-100"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Hapus
                                  </button>
                                )}
                                {allowDelete && confirmDeleteTxId === tx.id && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={deletingTxId === tx.id}
                                      onClick={() => handleDeleteTx(tx.id)}
                                      className="px-2 py-1 text-xs font-medium bg-red-700 text-white rounded hover:bg-red-800 disabled:opacity-60"
                                    >
                                      {deletingTxId === tx.id ? 'Menghapus...' : 'Ya, Hapus'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteTxId(null)}
                                      className="px-2 py-1 text-xs font-medium border border-slate-300 bg-white text-slate-700 rounded hover:bg-slate-50"
                                    >
                                      Batal
                                    </button>
                                  </>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
