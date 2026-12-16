import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatBirthDateDDMMYYYY } from '../../shared/memberExport';
import { parseMemberSheetRows, type ParsedMemberImportRow } from '../../shared/memberImport';
import type { OrganizationalUnit } from '../../shared/types';

const IMPORT_FORMAT_ERROR_MSG =
  'Gagal mengimport file, cek kembali judul kolom dan sesuaikan format kolom (No / Nipp / Nama / Jabatan / Kedudukan / Unit Kerja / Tgl Lahir / DPC).';

interface ExistingMemberLite {
  internal_code: string;
  official_number_placeholder: string | null;
}

interface Props {
  units: OrganizationalUnit[];
  existingMembers: ExistingMemberLite[];
  isGlobalDpd: boolean;
  defaultUnitId: number;
  onClose: () => void;
  onImported: (summaryMsg: string) => Promise<void>;
}

export function MemberImportModal({
  units,
  existingMembers,
  isGlobalDpd,
  defaultUnitId,
  onClose,
  onImported,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedMemberImportRow[]>([]);
  const [skippedBlankCount, setSkippedBlankCount] = useState(0);
  const [headerRowNumber, setHeaderRowNumber] = useState<number | null>(null);
  const [autoCreateUnits, setAutoCreateUnits] = useState(isGlobalDpd);
  const [fallbackUnitId, setFallbackUnitId] = useState<number>(defaultUnitId || units[0]?.id || 1);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const existingNippSet = useMemo(() => {
    const s = new Set<string>();
    for (const m of existingMembers) {
      s.add(m.internal_code.trim().toUpperCase());
      if (m.official_number_placeholder && m.official_number_placeholder.trim()) {
        s.add(m.official_number_placeholder.trim().toUpperCase());
      }
    }
    return s;
  }, [existingMembers]);

  const existingUnitKeySet = useMemo(() => {
    const s = new Set<string>();
    for (const u of units) {
      s.add(u.name.trim().toLowerCase().replace(/\s+/g, ' '));
      s.add(u.code.trim().toLowerCase().replace(/\s+/g, ' '));
    }
    return s;
  }, [units]);

  const analyzed = useMemo(() => {
    const newUnitNames = new Set<string>();
    const items = parsedRows.map((r) => {
      const nippKey = r.nipp.trim().toUpperCase();
      const duplicateInDb = Boolean(nippKey && existingNippSet.has(nippKey));
      const unitKey = r.unit_dpc_name.trim().toLowerCase().replace(/\s+/g, ' ');
      const isNewUnit = Boolean(unitKey && !existingUnitKeySet.has(unitKey));
      if (isNewUnit) {
        newUnitNames.add(r.unit_dpc_name.trim().replace(/\s+/g, ' '));
      }
      const status: 'ready' | 'dup_db' | 'dup_file' = duplicateInDb
        ? 'dup_db'
        : r.duplicateInFile
          ? 'dup_file'
          : 'ready';
      return { ...r, duplicateInDb, isNewUnit, status };
    });

    const readyRows = items.filter((x) => x.status === 'ready');
    const dupCount = items.length - readyRows.length;
    return {
      items,
      readyRows,
      dupCount,
      newUnitNames: Array.from(newUnitNames),
    };
  }, [parsedRows, existingNippSet, existingUnitKeySet]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setParsedRows([]);
        setHeaderRowNumber(null);
        setSkippedBlankCount(0);
        setErrorMsg(IMPORT_FORMAT_ERROR_MSG);
        return;
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });
      const parsed = parseMemberSheetRows(rawRows);
      if (parsed.headerRowIndex === -1 || parsed.rows.length === 0) {
        setParsedRows([]);
        setHeaderRowNumber(null);
        setSkippedBlankCount(0);
        setErrorMsg(IMPORT_FORMAT_ERROR_MSG);
        return;
      }
      setHeaderRowNumber(parsed.headerRowIndex + 1);
      setSkippedBlankCount(parsed.skippedBlankCount);
      setParsedRows(parsed.rows);
    } catch {
      setParsedRows([]);
      setHeaderRowNumber(null);
      setSkippedBlankCount(0);
      setErrorMsg(IMPORT_FORMAT_ERROR_MSG);
    }
  }

  function handleDownloadTemplate() {
    const templateRows = [
      ['NOMINATIF ANGGOTA SPKA DPD 9 JEMBER'],
      ['Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Daerah 9 Jember'],
      ['No', 'Nipp', 'Nama', 'Jabatan', 'Kedudukan', 'Unit Kerja', 'Tgl Lahir', 'DPC'],
      [1, '56553', 'Contoh Nama Anggota', 'PPKP', 'PUSDALOPKA', 'OPERASI', '14-05-1982', 'DPC Probolinggo'],
    ];
    const ws = XLSX.utils.aoa_to_sheet(templateRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data Anggota');
    XLSX.writeFile(wb, 'Template_Impor_Anggota_SISPKA.xlsx');
  }

  async function handleConfirmImport() {
    if (analyzed.readyRows.length === 0) return;
    setImporting(true);
    setErrorMsg('');
    try {
      const res = await apiRequest<{
        insertedCount: number;
        skippedCount: number;
        createdUnits: string[];
      }>('/api/internal/members/import', {
        method: 'POST',
        body: {
          rows: analyzed.readyRows.map((r) => ({
            full_name: r.full_name,
            nipp: r.nipp,
            job_position: r.job_position,
            kedudukan: r.kedudukan,
            birth_date: r.birth_date,
            work_unit: r.work_unit,
            unit_dpc_name: r.unit_dpc_name,
          })),
          autoCreateUnits: isGlobalDpd && autoCreateUnits,
          defaultUnitId: fallbackUnitId,
        },
      });
      const parts = [`${res.insertedCount} anggota berhasil diimpor sebagai Aktif`];
      if (res.skippedCount > 0) parts.push(`${res.skippedCount} duplikat/dilewati`);
      if (res.createdUnits.length > 0) parts.push(`unit DPC baru dibuat: ${res.createdUnits.join(', ')}`);
      await onImported(`${parts.join(' · ')}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data impor.');
    } finally {
      setImporting(false);
    }
  }

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-import-modal-title"
      className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-[#182B59] shrink-0" />
            <div className="min-w-0">
              <h3 id="member-import-modal-title" className="text-sm font-semibold text-slate-900">
                Impor Data Anggota dari Excel / CSV
              </h3>
              <p className="text-xs text-slate-500">
                Mendukung .xlsx, .xls, dan .csv. Semua baris baru otomatis berstatus Aktif dan ditampilkan pratinjau dulu sebelum disimpan.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup modal impor"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-md shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
              >
                <Upload className="w-4 h-4" />
                {fileName ? 'Ganti File Excel / CSV' : 'Pilih File Excel / CSV'}
              </button>
              {fileName && (
                <span className="text-xs text-slate-700 font-medium">
                  {fileName}
                  {headerRowNumber ? ` (header terdeteksi di baris ${headerRowNumber})` : ''}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 text-slate-700"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh Template Excel
            </button>
          </div>

          {errorMsg && (
            <div role="alert" className="px-4 py-3 text-xs bg-red-50 border border-red-200 text-red-800 rounded-md">
              {errorMsg}
            </div>
          )}

          {parsedRows.length > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <p className="text-slate-500">Total Baris Valid</p>
                  <p className="text-lg font-semibold font-mono text-slate-900">{parsedRows.length}</p>
                </div>
                <div className="border border-emerald-200 rounded-lg p-3 bg-emerald-50/70">
                  <p className="text-emerald-700">Siap Diimpor (Aktif)</p>
                  <p className="text-lg font-semibold font-mono text-emerald-800">{analyzed.readyRows.length}</p>
                </div>
                <div className="border border-amber-200 rounded-lg p-3 bg-amber-50/70">
                  <p className="text-amber-700">Duplikat NIPP (Dilewati)</p>
                  <p className="text-lg font-semibold font-mono text-amber-800">{analyzed.dupCount}</p>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <p className="text-slate-500">Baris Kosong Diabaikan</p>
                  <p className="text-lg font-semibold font-mono text-slate-900">{skippedBlankCount}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 bg-sky-50/70 border border-sky-200 rounded-lg p-3 text-xs">
                <div className="space-y-1">
                  {analyzed.newUnitNames.length > 0 ? (
                    <p className="text-sky-900">
                      Unit DPC berikut belum terdaftar di web:{' '}
                      <strong>{analyzed.newUnitNames.join(', ')}</strong>.
                    </p>
                  ) : (
                    <p className="text-sky-900">Semua nama Unit DPC pada file cocok dengan unit yang ada.</p>
                  )}
                  {isGlobalDpd && analyzed.newUnitNames.length > 0 && (
                    <label className="inline-flex items-center gap-2 text-sky-900 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoCreateUnits}
                        onChange={(e) => setAutoCreateUnits(e.target.checked)}
                      />
                      <span>Buat otomatis unit DPC baru yang belum terdaftar</span>
                    </label>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-slate-700 whitespace-nowrap">Unit default (jika kosong):</label>
                  <select
                    value={fallbackUnitId}
                    onChange={(e) => setFallbackUnitId(Number(e.target.value))}
                    className="px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full min-w-[980px] text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">No</th>
                        <th className="px-3 py-2.5 font-medium">Nipp</th>
                        <th className="px-3 py-2.5 font-medium">Nama</th>
                        <th className="px-3 py-2.5 font-medium">Jabatan</th>
                        <th className="px-3 py-2.5 font-medium">Kedudukan</th>
                        <th className="px-3 py-2.5 font-medium">Unit Kerja</th>
                        <th className="px-3 py-2.5 font-medium">Tgl Lahir</th>
                        <th className="px-3 py-2.5 font-medium">DPC</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {analyzed.items.map((row, idx) => (
                        <tr
                          key={`${row.rowNumber}-${idx}`}
                          className={row.status === 'ready' ? 'hover:bg-slate-50' : 'bg-amber-50/50 text-slate-600'}
                        >
                          <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                          <td className="px-3 py-2 font-mono">{row.nipp || '-'}</td>
                          <td className="px-3 py-2 font-medium text-slate-900">{row.full_name}</td>
                          <td className="px-3 py-2">{row.job_position || '-'}</td>
                          <td className="px-3 py-2">{row.kedudukan || '-'}</td>
                          <td className="px-3 py-2">{row.work_unit || '-'}</td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono">
                            {row.birth_date ? (
                              formatBirthDateDDMMYYYY(row.birth_date)
                            ) : row.birth_date_raw ? (
                              <span className="text-amber-700" title="Format tanggal belum dikenali">
                                {row.birth_date_raw}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.unit_dpc_name || '-'}
                            {row.isNewUnit && autoCreateUnits && isGlobalDpd && (
                              <span className="ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                                Unit Baru
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.status === 'ready' ? (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">
                                Siap Impor
                              </span>
                            ) : row.status === 'dup_db' ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                                Duplikat DB
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                                Duplikat File
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-600">
            {parsedRows.length === 0
              ? 'Pilih file Excel/CSV untuk melihat pratinjau data anggota.'
              : `${analyzed.readyRows.length} anggota siap ditambahkan ke database dengan status Aktif.`}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={importing || analyzed.readyRows.length === 0}
              onClick={handleConfirmImport}
              className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-50"
            >
              {importing
                ? 'Menyimpan...'
                : `Simpan ${analyzed.readyRows.length} Anggota ke Database`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
