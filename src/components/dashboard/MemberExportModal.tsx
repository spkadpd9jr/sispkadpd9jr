import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileSpreadsheet, Filter, X } from 'lucide-react';
import { downloadProtectedFile } from '../../lib/api';
import { getMemberDisplayCode } from '../../shared/memberCode';
import {
  buildMemberExportFilename,
  buildNominatifHeader,
  EMPTY_WORK_UNIT_FILTER,
  extractDistinctWorkUnits,
  filterMembersForExport,
  formatBirthDateDDMMYYYY,
} from '../../shared/memberExport';
import type { OrganizationalUnit } from '../../shared/types';

export interface MemberExportCandidate {
  id: number;
  internal_code: string;
  official_number_placeholder: string | null;
  full_name: string;
  unit_id: number;
  unit_name: string;
  membership_status: 'calon' | 'aktif' | 'nonaktif' | 'demisioner';
  job_position?: string | null;
  kedudukan?: string | null;
  birth_date?: string | null;
  work_unit?: string | null;
}

interface Props {
  units: OrganizationalUnit[];
  members: MemberExportCandidate[];
  isGlobalDpd: boolean;
  assignedUnitIds: number[];
  activeSearchQuery: string;
  onClose: () => void;
  onExported: (summaryMsg: string) => void;
}

export function MemberExportModal({
  units,
  members,
  isGlobalDpd,
  assignedUnitIds,
  activeSearchQuery,
  onClose,
  onExported,
}: Props) {
  const accessibleUnits = useMemo(() => {
    if (isGlobalDpd) return units;
    const allowed = new Set(assignedUnitIds);
    return units.filter((u) => allowed.has(u.id));
  }, [units, isGlobalDpd, assignedUnitIds]);

  const defaultUnitFilter =
    !isGlobalDpd && accessibleUnits.length === 1 ? String(accessibleUnits[0].id) : '';

  const [selectedUnitId, setSelectedUnitId] = useState<string>(defaultUnitFilter);
  const [selectedWorkUnit, setSelectedWorkUnit] = useState<string>('');
  const [applySearchQuery, setApplySearchQuery] = useState<boolean>(Boolean(activeSearchQuery.trim()));
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const parsedUnitId = selectedUnitId ? Number(selectedUnitId) : null;

  const workUnitOptions = useMemo(() => {
    const unitScoped = parsedUnitId
      ? members.filter((m) => Number(m.unit_id) === parsedUnitId)
      : members;
    return extractDistinctWorkUnits(unitScoped);
  }, [members, parsedUnitId]);

  useEffect(() => {
    if (!selectedWorkUnit) return;
    if (selectedWorkUnit === EMPTY_WORK_UNIT_FILTER) {
      if (!workUnitOptions.hasEmpty) setSelectedWorkUnit('');
      return;
    }
    const stillExists = workUnitOptions.values.some(
      (v) => v.toLowerCase() === selectedWorkUnit.toLowerCase()
    );
    if (!stillExists) {
      setSelectedWorkUnit('');
    }
  }, [workUnitOptions, selectedWorkUnit]);

  const unitTypeById = useMemo(() => {
    const map = new Map<number, 'DPD' | 'DPC'>();
    for (const u of units) {
      map.set(u.id, u.unit_type);
    }
    return map;
  }, [units]);

  const previewRows = useMemo(() => {
    const filtered = filterMembersForExport(members, {
      unitId: parsedUnitId,
      workUnit: selectedWorkUnit,
      q: applySearchQuery ? activeSearchQuery : '',
    });
    return [...filtered].sort((a, b) => {
      const typeA = unitTypeById.get(a.unit_id) === 'DPD' ? 0 : 1;
      const typeB = unitTypeById.get(b.unit_id) === 'DPD' ? 0 : 1;
      if (typeA !== typeB) return typeA - typeB;
      const unitCmp = (a.unit_name || '').localeCompare(b.unit_name || '', 'id', { sensitivity: 'base' });
      if (unitCmp !== 0) return unitCmp;
      return a.full_name.localeCompare(b.full_name, 'id', { sensitivity: 'base' });
    });
  }, [members, parsedUnitId, selectedWorkUnit, applySearchQuery, activeSearchQuery, unitTypeById]);

  const selectedUnitObj = accessibleUnits.find((u) => u.id === parsedUnitId) || null;
  const banner = useMemo(
    () => buildNominatifHeader(selectedUnitObj?.name || null, selectedUnitObj?.unit_type || null),
    [selectedUnitObj]
  );

  const outputFilename = useMemo(
    () =>
      buildMemberExportFilename({
        unitLabel: selectedUnitObj?.name || null,
        workUnit: selectedWorkUnit || null,
      }),
    [selectedUnitObj, selectedWorkUnit]
  );

  async function handleDownload() {
    setDownloading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams();
      if (parsedUnitId) qs.set('unitId', String(parsedUnitId));
      if (selectedWorkUnit) qs.set('workUnit', selectedWorkUnit);
      if (applySearchQuery && activeSearchQuery.trim()) qs.set('q', activeSearchQuery.trim());

      await downloadProtectedFile(
        `/api/internal/members/export/xlsx?${qs.toString()}`,
        outputFilename
      );

      const unitDesc = selectedUnitObj ? selectedUnitObj.name : 'DPD 9 JEMBER (Semua Unit)';
      const workDesc =
        selectedWorkUnit === EMPTY_WORK_UNIT_FILTER
          ? 'Unit Kerja Kosong'
          : selectedWorkUnit || 'Semua Unit Kerja';
      onExported(
        `Berhasil Export Excel (${previewRows.length} anggota · ${unitDesc} · ${workDesc}).`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal melakukan Export Excel data anggota.');
    } finally {
      setDownloading(false);
    }
  }

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-export-modal-title"
      className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-[#182B59] shrink-0" />
            <div className="min-w-0">
              <h3 id="member-export-modal-title" className="text-sm font-semibold text-slate-900">
                Export Excel Data Anggota (.xlsx)
              </h3>
              <p className="text-xs text-slate-500">
                Pilih Unit DPC / DPD dan Unit Kerja untuk melihat pratinjau format Nominatif sebelum Export Excel.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup modal Export Excel"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-md shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Filter className="w-3.5 h-3.5 text-[#182B59]" />
              <span>Filter Data Export Excel</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="export-filter-unit-dpc" className="block text-xs font-medium text-slate-700 mb-1">
                  Unit DPC / DPD
                </label>
                <select
                  id="export-filter-unit-dpc"
                  value={selectedUnitId}
                  onChange={(e) => setSelectedUnitId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {(isGlobalDpd || accessibleUnits.length > 1) && (
                    <option value="">Semua Unit (DPD 9 JEMBER)</option>
                  )}
                  {accessibleUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.unit_type})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="export-filter-work-unit" className="block text-xs font-medium text-slate-700 mb-1">
                  Unit Kerja
                </label>
                <select
                  id="export-filter-work-unit"
                  value={selectedWorkUnit}
                  onChange={(e) => setSelectedWorkUnit(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="">Semua Unit Kerja</option>
                  {workUnitOptions.values.map((wu) => (
                    <option key={wu} value={wu}>
                      {wu}
                    </option>
                  ))}
                  {workUnitOptions.hasEmpty && (
                    <option value={EMPTY_WORK_UNIT_FILTER}>Belum Diisi / Kosong</option>
                  )}
                </select>
              </div>
            </div>

            {activeSearchQuery.trim() && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={applySearchQuery}
                  onChange={(e) => setApplySearchQuery(e.target.checked)}
                />
                <span>
                  Terapkan kata kunci pencarian tabel saat ini: <strong>&quot;{activeSearchQuery.trim()}&quot;</strong>
                </span>
              </label>
            )}
          </div>

          {errorMsg && (
            <div role="alert" className="px-4 py-3 text-xs bg-red-50 border border-red-200 text-red-800 rounded-md">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="border border-emerald-200 rounded-lg p-3 bg-emerald-50/70">
              <p className="text-emerald-700">Jumlah Anggota Terpilih</p>
              <p className="text-lg font-semibold font-mono text-emerald-900">{previewRows.length}</p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3 bg-white">
              <p className="text-slate-500">Filter Unit DPC / DPD</p>
              <p className="text-sm font-semibold text-slate-900 truncate">
                {selectedUnitObj ? selectedUnitObj.name : 'DPD 9 JEMBER (Semua Unit)'}
              </p>
            </div>
            <div className="border border-slate-200 rounded-lg p-3 bg-white">
              <p className="text-slate-500">Filter Unit Kerja</p>
              <p className="text-sm font-semibold text-slate-900 truncate">
                {selectedWorkUnit === EMPTY_WORK_UNIT_FILTER
                  ? 'Belum Diisi'
                  : selectedWorkUnit || 'Semua Unit Kerja'}
              </p>
            </div>
          </div>

          <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span className="font-medium text-slate-800">Pratinjau Hasil Export Excel</span>
              <span>
                {previewRows.length > 15
                  ? `Menampilkan 15 dari ${previewRows.length} anggota`
                  : `${previewRows.length} anggota`}
              </span>
            </div>

            {previewRows.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Tidak ada anggota yang cocok dengan kombinasi filter yang dipilih.
              </div>
            ) : (
              <div>
                <div className="bg-[#182B59] text-white text-center px-4 py-3">
                  <div className="text-sm font-bold tracking-wide uppercase">{banner.title}</div>
                  <div className="text-xs italic text-slate-200 mt-0.5">{banner.subtitle}</div>
                </div>
                <div className="h-2 bg-white border-b border-slate-200" />
                <div className="overflow-x-auto max-h-[300px]">
                  <table className="w-full min-w-[820px] text-xs text-left border-collapse">
                    <thead className="bg-[#1E3A6E] text-white sticky top-0">
                      <tr>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289] w-12">No</th>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289]">Nipp</th>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289]">Nama</th>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289]">Jabatan</th>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289]">Kedudukan</th>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289]">Unit Kerja</th>
                        <th className="px-3 py-2 font-semibold text-center border-r border-[#335289]">Tgl Lahir</th>
                        <th className="px-3 py-2 font-semibold text-center">DPC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {previewRows.slice(0, 15).map((m, idx) => (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 text-center font-mono text-slate-700 border-r border-slate-200">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2 text-center font-mono text-slate-800 border-r border-slate-200 whitespace-nowrap">
                            {getMemberDisplayCode(m)}
                          </td>
                          <td className="px-3 py-2 font-medium text-slate-900 border-r border-slate-200 whitespace-nowrap">
                            {m.full_name}
                          </td>
                          <td className="px-3 py-2 text-slate-700 border-r border-slate-200">
                            {m.job_position || '-'}
                          </td>
                          <td className="px-3 py-2 text-slate-700 border-r border-slate-200">
                            {m.kedudukan || '-'}
                          </td>
                          <td className="px-3 py-2 text-slate-700 border-r border-slate-200 whitespace-nowrap">
                            {m.work_unit || '-'}
                          </td>
                          <td className="px-3 py-2 text-center font-mono text-slate-700 border-r border-slate-200 whitespace-nowrap">
                            {formatBirthDateDDMMYYYY(m.birth_date) || '-'}
                          </td>
                          <td className="px-3 py-2 text-center text-slate-700 whitespace-nowrap">
                            {m.unit_name}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-600 truncate max-w-full sm:max-w-[60%]" title={outputFilename}>
            Nama berkas: <span className="font-mono font-medium text-slate-800">{outputFilename}</span>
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
              disabled={downloading || previewRows.length === 0}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {downloading
                ? 'Menyiapkan Excel...'
                : `Export Excel (${previewRows.length} Anggota)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
