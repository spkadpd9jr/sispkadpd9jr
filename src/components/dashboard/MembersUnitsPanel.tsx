import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatTanggal, statusLabel } from '../../lib/format';
import { findDuplicateMemberCode, getMemberDisplayCode } from '../../shared/memberCode';
import { formatBirthDateDDMMYYYY } from '../../shared/memberExport';
import { classifyBoardHierarchy } from '../../shared/orgHierarchy';
import { getPeriodRemainingIndicator } from '../../shared/periodStatus';
import type { AuthUser, LeadershipPeriod, OrganizationalUnit } from '../../shared/types';
import { MemberExportModal } from './MemberExportModal';
import { MemberImportModal } from './MemberImportModal';
import { SearchableMemberSelect } from './SearchableMemberSelect';

const MEMBERS_PAGE_SIZE = 50;

interface MemberRow {
  id: number;
  internal_code: string;
  official_number_placeholder: string | null;
  full_name: string;
  unit_id: number;
  unit_name: string;
  membership_status: 'calon' | 'aktif' | 'nonaktif' | 'demisioner';
  join_date: string | null;
  email_private: string | null;
  phone_private: string | null;
  address_private: string | null;
  job_position?: string | null;
  kedudukan?: string | null;
  birth_date?: string | null;
  work_unit?: string | null;
  is_public_profile: number;
  public_display_name: string | null;
  public_bio: string | null;
  is_dummy: number;
  account_username: string | null;
  avatar_data_url?: string | null;
}

function getMemberInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

interface AppointmentRow {
  id: number;
  member_id: number;
  unit_id: number;
  period_id: number;
  full_name: string;
  internal_code: string;
  official_number_placeholder?: string | null;
  unit_name: string;
  period_name: string;
  position_title: string;
  position_group:
    | 'ketua'
    | 'wakil_ketua'
    | 'sekretaris'
    | 'bendahara'
    | 'pengurus'
    | 'pimpinan'
    | 'sekretariat'
    | 'koorbid_roadmap';
  is_public_visible: number;
  start_date: string;
  status: 'aktif' | 'selesai';
}

interface Props {
  user: AuthUser;
}

export function MembersUnitsPanel({ user }: Props) {
  const [subTab, setSubTab] = useState<'members' | 'periods' | 'units'>('members');
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [periods, setPeriods] = useState<LeadershipPeriod[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [allMembers, setAllMembers] = useState<MemberRow[]>([]);
  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [memberSort, setMemberSort] = useState<
    | 'default'
    | 'nipp_asc'
    | 'nipp_desc'
    | 'name_asc'
    | 'name_desc'
    | 'job_asc'
    | 'job_desc'
    | 'kedudukan_asc'
    | 'kedudukan_desc'
    | 'work_unit_asc'
    | 'work_unit_desc'
    | 'birth_date_asc'
    | 'birth_date_desc'
    | 'unit_dpc_asc'
    | 'unit_dpc_desc'
  >('default');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Member Create/Edit Form
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<number | null>(null);
  const [confirmDeleteMemberId, setConfirmDeleteMemberId] = useState<number | null>(null);
  const [mName, setMName] = useState('');
  const [mOfficialNo, setMOfficialNo] = useState('');
  const [mUnitId, setMUnitId] = useState<number>(user.primaryUnitId || 1);
  const [mStatus, setMStatus] = useState<'calon' | 'aktif' | 'nonaktif' | 'demisioner'>('aktif');
  const [mJobPosition, setMJobPosition] = useState('');
  const [mKedudukan, setMKedudukan] = useState('');
  const [mBirthDate, setMBirthDate] = useState('');
  const [mWorkUnit, setMWorkUnit] = useState('');
  const [mEmail, setMEmail] = useState('');
  const [mPhone, setMPhone] = useState('');
  const [mPublic, setMPublic] = useState(false);
  const [mPublicName, setMPublicName] = useState('');
  const [mBio, setMBio] = useState('');
  const [mDummy, setMDummy] = useState(false);
  const [mAvatarDataUrl, setMAvatarDataUrl] = useState<string | null>(null);
  const [mAvatarBusy, setMAvatarBusy] = useState(false);
  const [mAvatarError, setMAvatarError] = useState<string | null>(null);

  // Unit Create/Edit Form
  const [editingUnitId, setEditingUnitId] = useState<number | null>(null);
  const [confirmDeleteUnitId, setConfirmDeleteUnitId] = useState<number | null>(null);
  const [uCode, setUCode] = useState('');
  const [uName, setUName] = useState('');
  const [uStatus, setUStatus] = useState<'aktif' | 'nonaktif' | 'placeholder'>('aktif');
  const [uAddr, setUAddr] = useState('');
  const [uContact, setUContact] = useState('');
  const [uDesc, setUDesc] = useState('');
  const [uPublic, setUPublic] = useState(true);

  // Period Create/Edit Form
  const [editingPeriodId, setEditingPeriodId] = useState<number | null>(null);
  const [confirmDeletePeriodId, setConfirmDeletePeriodId] = useState<number | null>(null);
  const [expandedPeriodIds, setExpandedPeriodIds] = useState<number[]>([]);
  const [pName, setPName] = useState('');
  const [pUnitId, setPUnitId] = useState<number>(user.primaryUnitId || 1);
  const [pStart, setPStart] = useState('2026-01-01');
  const [pEnd, setPEnd] = useState('2029-12-31');
  const [pNotes, setPNotes] = useState('');

  // Appointment Create/Edit Form
  const [editingAppointmentId, setEditingAppointmentId] = useState<number | null>(null);
  const [confirmDeleteAppointmentId, setConfirmDeleteAppointmentId] = useState<number | null>(null);
  const [appMemberId, setAppMemberId] = useState<number>(0);
  const [appUnitId, setAppUnitId] = useState<number>(1);
  const [appPeriodId, setAppPeriodId] = useState<number>(1);
  const [appTitle, setAppTitle] = useState('');
  const [appGroup, setAppGroup] = useState<AppointmentRow['position_group']>('pengurus');
  const [appStatus, setAppStatus] = useState<'aktif' | 'selesai'>('aktif');
  const [appPublic, setAppPublic] = useState(false);

  const canViewMembers = user.permissions.includes('members:view');
  const canCreateMember = user.permissions.includes('members:create');
  const canUpdateMember = user.permissions.includes('members:update');
  const canDeleteMember =
    user.permissions.includes('members:archive') || user.permissions.includes('members:update');
  const canManageUnits = user.permissions.includes('units:manage');
  const canManagePeriods = user.permissions.includes('periods:manage');

  const isGlobalDpd = user.roles.some(
    (r) =>
      ['superadmin', 'ketua_dpd', 'wakil_ketua_dpd', 'sekretaris_dpd', 'bendahara_dpd', 'pengurus_dpd'].includes(r.roleCode) ||
      r.unitType === 'DPD'
  );
  const assignedUnitIds = user.roles.map((r) => r.unitId).filter((x): x is number => x !== null);

  async function loadAll() {
    setLoading(true);
    try {
      const canView = user.permissions.includes('members:view');
      const [uRes, pRes, allMRes, aRes] = await Promise.all([
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
        apiRequest<{ periods: LeadershipPeriod[] }>('/api/internal/periods'),
        canView
          ? apiRequest<{ members: MemberRow[] }>('/api/internal/members')
          : Promise.resolve({ members: [] }),
        canView || user.permissions.includes('units:view')
          ? apiRequest<{ appointments: AppointmentRow[] }>('/api/internal/appointments')
          : Promise.resolve({ appointments: [] }),
      ]);
      const fullMemberList = allMRes.members;
      setUnits(uRes.units);
      setPeriods(pRes.periods);
      setMembers(fullMemberList);
      setAllMembers(fullMemberList);
      setAppointments(aRes.appointments);
      if (fullMemberList.length > 0 && appMemberId === 0) {
        const firstAlpha = [...fullMemberList].sort((a, b) =>
          a.full_name.localeCompare(b.full_name, 'id', { sensitivity: 'base' })
        )[0];
        setAppMemberId(firstAlpha.id);
      }
      if (pRes.periods.length > 0 && editingAppointmentId === null) {
        const active = pRes.periods.find((p) => p.status === 'aktif') || pRes.periods[0];
        setAppPeriodId(active.id);
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat data.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const filteredMembers = useMemo(() => {
    const qLower = searchQ.trim().toLowerCase();
    const base = allMembers.length > 0 ? allMembers : members;
    if (!qLower) return base;
    return base.filter((m) => {
      const haystack = [
        m.full_name,
        m.internal_code,
        m.official_number_placeholder || '',
        m.unit_name,
        m.job_position || '',
        m.kedudukan || '',
        m.work_unit || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(qLower);
    });
  }, [allMembers, members, searchQ]);

  const sortedMembers = useMemo(() => {
    if (memberSort === 'default') return filteredMembers;
    return [...filteredMembers].sort((a, b) => {
      if (memberSort === 'name_asc') {
        return a.full_name.localeCompare(b.full_name, 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'name_desc') {
        return b.full_name.localeCompare(a.full_name, 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'job_asc') {
        return (a.job_position || '').localeCompare(b.job_position || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'job_desc') {
        return (b.job_position || '').localeCompare(a.job_position || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'kedudukan_asc') {
        return (a.kedudukan || '').localeCompare(b.kedudukan || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'kedudukan_desc') {
        return (b.kedudukan || '').localeCompare(a.kedudukan || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'work_unit_asc') {
        return (a.work_unit || '').localeCompare(b.work_unit || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'work_unit_desc') {
        return (b.work_unit || '').localeCompare(a.work_unit || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'birth_date_asc') {
        return (a.birth_date || '').localeCompare(b.birth_date || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'birth_date_desc') {
        return (b.birth_date || '').localeCompare(a.birth_date || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'unit_dpc_asc') {
        return (a.unit_name || '').localeCompare(b.unit_name || '', 'id', { sensitivity: 'base' });
      }
      if (memberSort === 'unit_dpc_desc') {
        return (b.unit_name || '').localeCompare(a.unit_name || '', 'id', { sensitivity: 'base' });
      }
      const codeA = getMemberDisplayCode(a);
      const codeB = getMemberDisplayCode(b);
      if (memberSort === 'nipp_asc') {
        return codeA.localeCompare(codeB, 'id', { numeric: true, sensitivity: 'base' });
      }
      return codeB.localeCompare(codeA, 'id', { numeric: true, sensitivity: 'base' });
    });
  }, [filteredMembers, memberSort]);

  const totalFilteredMembers = sortedMembers.length;
  const totalPages = Math.max(1, Math.ceil(totalFilteredMembers / MEMBERS_PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQ, memberSort]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedMembers = useMemo(() => {
    const start = (safeCurrentPage - 1) * MEMBERS_PAGE_SIZE;
    return sortedMembers.slice(start, start + MEMBERS_PAGE_SIZE);
  }, [sortedMembers, safeCurrentPage]);

  const pageNumbers = useMemo(() => {
    const pages: Array<number | 'ellipsis'> = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
      return pages;
    }
    pages.push(1);
    if (safeCurrentPage > 3) pages.push('ellipsis');
    const start = Math.max(2, safeCurrentPage - 1);
    const end = Math.min(totalPages - 1, safeCurrentPage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (safeCurrentPage < totalPages - 2) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  }, [totalPages, safeCurrentPage]);

  const appointmentMemberOptions = useMemo(() => {
    const source = allMembers.length > 0 ? allMembers : members;
    return [...source].sort((a, b) =>
      a.full_name.localeCompare(b.full_name, 'id', { sensitivity: 'base' })
    );
  }, [allMembers, members]);

  function toggleHeaderSort(
    field: 'nipp' | 'name' | 'job' | 'kedudukan' | 'work_unit' | 'birth_date' | 'unit_dpc'
  ) {
    if (field === 'nipp') {
      setMemberSort((prev) => (prev === 'nipp_asc' ? 'nipp_desc' : 'nipp_asc'));
    } else if (field === 'name') {
      setMemberSort((prev) => (prev === 'name_asc' ? 'name_desc' : 'name_asc'));
    } else if (field === 'job') {
      setMemberSort((prev) => (prev === 'job_asc' ? 'job_desc' : 'job_asc'));
    } else if (field === 'kedudukan') {
      setMemberSort((prev) => (prev === 'kedudukan_asc' ? 'kedudukan_desc' : 'kedudukan_asc'));
    } else if (field === 'work_unit') {
      setMemberSort((prev) => (prev === 'work_unit_asc' ? 'work_unit_desc' : 'work_unit_asc'));
    } else if (field === 'birth_date') {
      setMemberSort((prev) => (prev === 'birth_date_asc' ? 'birth_date_desc' : 'birth_date_asc'));
    } else {
      setMemberSort((prev) => (prev === 'unit_dpc_asc' ? 'unit_dpc_desc' : 'unit_dpc_asc'));
    }
  }

  function resetMemberForm() {
    setEditingMemberId(null);
    setMName('');
    setMOfficialNo('');
    setMUnitId(user.primaryUnitId || 1);
    setMStatus('aktif');
    setMJobPosition('');
    setMKedudukan('');
    setMBirthDate('');
    setMWorkUnit('');
    setMEmail('');
    setMPhone('');
    setMPublic(false);
    setMPublicName('');
    setMBio('');
    setMDummy(false);
    setMAvatarDataUrl(null);
    setMAvatarError(null);
    setMAvatarBusy(false);
    setShowMemberForm(false);
  }

  function startEditMember(m: MemberRow) {
    setEditingMemberId(m.id);
    setMName(m.full_name);
    setMOfficialNo(m.official_number_placeholder || '');
    setMUnitId(m.unit_id);
    setMStatus(m.membership_status);
    setMJobPosition(m.job_position || '');
    setMKedudukan(m.kedudukan || '');
    setMBirthDate(m.birth_date || '');
    setMWorkUnit(m.work_unit || '');
    setMEmail(m.email_private || '');
    setMPhone(m.phone_private || '');
    setMPublic(m.is_public_profile === 1);
    setMPublicName(m.public_display_name || '');
    setMBio(m.public_bio || '');
    setMDummy(m.is_dummy === 1);
    setMAvatarDataUrl(m.avatar_data_url || null);
    setMAvatarError(null);
    setMAvatarBusy(false);
    setShowMemberForm(true);
    setConfirmDeleteMemberId(null);
  }

  function syncLocalMemberAvatar(memberId: number, nextAvatar: string | null) {
    setMAvatarDataUrl(nextAvatar);
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, avatar_data_url: nextAvatar } : m)));
    setAllMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, avatar_data_url: nextAvatar } : m)));
  }

  async function handleMemberAvatarFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || editingMemberId === null) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setMAvatarError('Format foto harus JPG, PNG, atau WEBP.');
      return;
    }
    if (file.size > 1024 * 1024) {
      setMAvatarError('Ukuran foto maksimal 1 MB.');
      return;
    }

    setMAvatarError(null);
    setMAvatarBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Gagal membaca berkas gambar.'));
        };
        reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
        reader.readAsDataURL(file);
      });

      const res = await apiRequest<{ avatarDataUrl: string | null }>(`/api/internal/members/${editingMemberId}/avatar`, {
        method: 'PUT',
        body: { avatarDataUrl: dataUrl },
      });
      syncLocalMemberAvatar(editingMemberId, res.avatarDataUrl ?? dataUrl);
      setFeedback({ type: 'ok', msg: `Foto profil "${mName}" berhasil diperbarui.` });
    } catch (err) {
      setMAvatarError(err instanceof Error ? err.message : 'Gagal mengunggah foto profil.');
    } finally {
      setMAvatarBusy(false);
    }
  }

  async function handleRemoveMemberAvatar() {
    if (editingMemberId === null) return;
    setMAvatarError(null);
    setMAvatarBusy(true);
    try {
      await apiRequest(`/api/internal/members/${editingMemberId}/avatar`, {
        method: 'PUT',
        body: { avatarDataUrl: null },
      });
      syncLocalMemberAvatar(editingMemberId, null);
      setFeedback({ type: 'ok', msg: `Foto profil "${mName}" berhasil dihapus.` });
    } catch (err) {
      setMAvatarError(err instanceof Error ? err.message : 'Gagal menghapus foto profil.');
    } finally {
      setMAvatarBusy(false);
    }
  }

  const duplicateMemberConflict = findDuplicateMemberCode(mOfficialNo, members, editingMemberId);

  async function handleSubmitMember(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (duplicateMemberConflict) {
      setFeedback({
        type: 'err',
        msg: `NIPP "${mOfficialNo.trim()}" sudah digunakan oleh ${duplicateMemberConflict.full_name}. Gunakan angka atau nomor NIPP yang berbeda.`,
      });
      return;
    }
    const payload = {
      full_name: mName,
      official_number_placeholder: mOfficialNo,
      unit_id: mUnitId,
      membership_status: mStatus,
      job_position: mJobPosition,
      kedudukan: mKedudukan,
      birth_date: mBirthDate || null,
      work_unit: mWorkUnit,
      email_private: mEmail,
      phone_private: mPhone,
      is_public_profile: mPublic,
      public_display_name: mPublicName,
      public_bio: mBio,
      is_dummy: mDummy,
    };

    try {
      if (editingMemberId !== null) {
        await apiRequest(`/api/internal/members/${editingMemberId}`, {
          method: 'PUT',
          body: payload,
        });
        setFeedback({ type: 'ok', msg: `Profil anggota "${mName}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/internal/members', {
          method: 'POST',
          body: payload,
        });
        setFeedback({ type: 'ok', msg: 'Profil anggota berhasil dicatat (terpisah dari akun login).' });
      }
      resetMemberForm();
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan profil anggota.' });
    }
  }

  async function handleDeleteMember(m: MemberRow) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/members/${m.id}`, { method: 'DELETE' });
      setConfirmDeleteMemberId(null);
      if (editingMemberId === m.id) resetMemberForm();
      setFeedback({ type: 'ok', msg: `Profil anggota "${m.full_name}" berhasil dihapus.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus anggota.' });
    }
  }

  async function toggleMemberPublic(m: MemberRow) {
    try {
      await apiRequest(`/api/internal/members/${m.id}`, {
        method: 'PUT',
        body: { is_public_profile: m.is_public_profile !== 1 },
      });
      setFeedback({ type: 'ok', msg: `Visibilitas publik untuk ${m.full_name} diperbarui.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui visibilitas.' });
    }
  }

  function resetUnitForm() {
    setEditingUnitId(null);
    setUCode('');
    setUName('');
    setUStatus('aktif');
    setUAddr('');
    setUContact('');
    setUDesc('');
    setUPublic(true);
  }

  function startEditUnit(u: OrganizationalUnit) {
    setEditingUnitId(u.id);
    setUCode(u.code);
    setUName(u.name);
    setUStatus(
      (['aktif', 'nonaktif', 'placeholder'].includes(u.status) ? u.status : 'aktif') as
        | 'aktif'
        | 'nonaktif'
        | 'placeholder'
    );
    setUAddr(u.address_placeholder || '');
    setUContact(u.contact_placeholder || '');
    setUDesc(u.description || '');
    setUPublic(u.is_public_visible === 1);
    setConfirmDeleteUnitId(null);
  }

  async function handleSubmitUnit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      if (editingUnitId !== null) {
        await apiRequest(`/api/internal/units/${editingUnitId}`, {
          method: 'PUT',
          body: {
            code: uCode,
            name: uName,
            status: uStatus,
            is_public_visible: uPublic,
            address_placeholder: uAddr,
            contact_placeholder: uContact,
            description: uDesc,
          },
        });
        setFeedback({ type: 'ok', msg: `Profil unit "${uName}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/internal/units', {
          method: 'POST',
          body: {
            code: uCode,
            name: uName,
            unit_type: 'DPC',
            status: uStatus,
            is_public_visible: uPublic,
            address_placeholder: uAddr || undefined,
            contact_placeholder: uContact || undefined,
            description: uDesc || undefined,
          },
        });
        setFeedback({ type: 'ok', msg: 'Unit DPC berhasil ditambahkan.' });
      }
      resetUnitForm();
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan unit.' });
    }
  }

  async function handleDeleteUnit(u: OrganizationalUnit) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/units/${u.id}`, { method: 'DELETE' });
      setConfirmDeleteUnitId(null);
      if (editingUnitId === u.id) resetUnitForm();
      setFeedback({ type: 'ok', msg: `Unit DPC "${u.name}" berhasil dihapus.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus unit DPC.' });
    }
  }

  function togglePeriodExpanded(periodId: number) {
    setExpandedPeriodIds((prev) =>
      prev.includes(periodId) ? prev.filter((id) => id !== periodId) : [...prev, periodId]
    );
  }

  function resetPeriodForm() {
    setEditingPeriodId(null);
    setPName('');
    setPUnitId(user.primaryUnitId || 1);
    setPStart('2026-01-01');
    setPEnd('2029-12-31');
    setPNotes('');
  }

  function startEditPeriod(p: LeadershipPeriod) {
    setEditingPeriodId(p.id);
    setPName(p.name);
    setPUnitId(p.unit_id || 1);
    setPStart(p.start_date);
    setPEnd(p.end_date);
    setPNotes(p.notes || '');
    setConfirmDeletePeriodId(null);
  }

  async function handleSubmitPeriod(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      if (editingPeriodId !== null) {
        await apiRequest(`/api/internal/periods/${editingPeriodId}`, {
          method: 'PUT',
          body: { name: pName, unit_id: pUnitId, start_date: pStart, end_date: pEnd, notes: pNotes },
        });
        setFeedback({ type: 'ok', msg: `Periode "${pName}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/internal/periods', {
          method: 'POST',
          body: {
            name: pName,
            unit_id: pUnitId,
            start_date: pStart,
            end_date: pEnd,
            notes: pNotes,
            status: 'draft',
            is_placeholder: false,
          },
        });
        setFeedback({ type: 'ok', msg: 'Periode kepengurusan baru ditambahkan sebagai draf.' });
      }
      resetPeriodForm();
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan periode.' });
    }
  }

  async function handleDeletePeriod(p: LeadershipPeriod) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/periods/${p.id}`, { method: 'DELETE' });
      setConfirmDeletePeriodId(null);
      if (editingPeriodId === p.id) resetPeriodForm();
      setFeedback({ type: 'ok', msg: `Periode "${p.name}" berhasil dihapus.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus periode.' });
    }
  }

  async function handlePeriodStatus(id: number, status: 'draft' | 'aktif' | 'selesai') {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/periods/${id}/status`, { method: 'PATCH', body: { status } });
      setFeedback({ type: 'ok', msg: 'Status periode diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengubah status periode.' });
    }
  }

  function resetAppointmentForm() {
    setEditingAppointmentId(null);
    setAppTitle('');
    setAppGroup('pengurus');
    setAppStatus('aktif');
    setAppPublic(false);
    if (appointmentMemberOptions.length > 0) setAppMemberId(appointmentMemberOptions[0].id);
  }

  function startEditAppointment(a: AppointmentRow) {
    setEditingAppointmentId(a.id);
    setAppMemberId(a.member_id);
    setAppUnitId(a.unit_id);
    setAppPeriodId(a.period_id);
    setAppTitle(a.position_title);
    const normalizedGroup: AppointmentRow['position_group'] =
      a.position_group === 'sekretariat'
        ? 'sekretaris'
        : a.position_group === 'pimpinan'
          ? a.position_title.toLowerCase().includes('wakil')
            ? 'wakil_ketua'
            : 'ketua'
          : a.position_group === 'koorbid_roadmap'
            ? 'pengurus'
            : a.position_group;
    setAppGroup(normalizedGroup);
    setAppStatus(a.status);
    setAppPublic(a.is_public_visible === 1);
    setConfirmDeleteAppointmentId(null);
  }

  async function handleSubmitAppointment(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      if (editingAppointmentId !== null) {
        await apiRequest(`/api/internal/appointments/${editingAppointmentId}`, {
          method: 'PUT',
          body: {
            member_id: appMemberId,
            unit_id: appUnitId,
            period_id: appPeriodId,
            position_title: appTitle,
            position_group: appGroup,
            status: appStatus,
            is_public_visible: appPublic,
          },
        });
        setFeedback({ type: 'ok', msg: `Penugasan jabatan "${appTitle}" berhasil diperbarui.` });
      } else {
        await apiRequest('/api/internal/appointments', {
          method: 'POST',
          body: {
            member_id: appMemberId,
            unit_id: appUnitId,
            period_id: appPeriodId,
            position_title: appTitle,
            position_group: appGroup,
            is_public_visible: appPublic,
            start_date: new Date().toISOString().slice(0, 10),
          },
        });
        setFeedback({ type: 'ok', msg: 'Penugasan jabatan tercatat pada riwayat periode.' });
      }
      resetAppointmentForm();
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menyimpan penugasan.' });
    }
  }

  async function handleDeleteAppointment(a: AppointmentRow) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/appointments/${a.id}`, { method: 'DELETE' });
      setConfirmDeleteAppointmentId(null);
      if (editingAppointmentId === a.id) resetAppointmentForm();
      setFeedback({ type: 'ok', msg: `Penugasan "${a.position_title}" (${a.full_name}) dihapus.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus penugasan.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Manajemen Data</h2>
          <p className="text-xs text-slate-600">
            Kelola database anggota, profil pengurus, periode kepengurusan, penugasan jabatan, serta unit organisasi DPD dan DPC dalam satu sistem terintegrasi.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          {[
            { id: 'members', label: 'Data Anggota' },
            { id: 'periods', label: 'Periode & Jabatan' },
            { id: 'units', label: 'Unit DPD / DPC' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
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

      {/* MEMBERS SUBTAB */}
      {subTab === 'members' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Cari anggota"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Cari nama, NIPP, unit kerja, atau DPC (mis. dpc ketapang)..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              />
            </div>

            {(canViewMembers || canCreateMember) && (
              <div className="flex flex-wrap items-center gap-2">
                {canViewMembers && (
                  <button
                    type="button"
                    onClick={() => setShowExportModal(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white border border-emerald-700/30 text-emerald-800 rounded-md hover:bg-emerald-50 whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    Export Excel
                  </button>
                )}
                {canCreateMember && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowImportModal(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white border border-[#182B59]/30 text-[#182B59] rounded-md hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      Impor Excel / CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (showMemberForm) {
                          resetMemberForm();
                        } else {
                          setEditingMemberId(null);
                          setShowMemberForm(true);
                        }
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      {showMemberForm ? 'Tutup Form' : 'Tambah Profil Anggota'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {showExportModal && (
            <MemberExportModal
              units={units}
              members={allMembers.length > 0 ? allMembers : members}
              isGlobalDpd={isGlobalDpd}
              assignedUnitIds={assignedUnitIds}
              activeSearchQuery={searchQ}
              onClose={() => setShowExportModal(false)}
              onExported={(msg) => setFeedback({ type: 'ok', msg })}
            />
          )}

          {showImportModal && (
            <MemberImportModal
              units={units}
              existingMembers={allMembers.length > 0 ? allMembers : members}
              isGlobalDpd={isGlobalDpd}
              defaultUnitId={user.primaryUnitId || 1}
              onClose={() => setShowImportModal(false)}
              onImported={async (msg) => {
                setShowImportModal(false);
                setFeedback({ type: 'ok', msg });
                await loadAll();
              }}
            />
          )}

          {showMemberForm && (
            <form onSubmit={handleSubmitMember} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {editingMemberId !== null ? `Edit Profil Anggota: ${mName}` : 'Tambah Profil Anggota Baru'}
                </h3>
                {editingMemberId !== null && (
                  <button
                    type="button"
                    onClick={resetMemberForm}
                    className="text-xs text-slate-600 hover:underline"
                  >
                    Batal Edit
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Profil anggota terpisah dari akun login. Secara default seluruh data pribadi tidak tampil di portal publik.
              </p>
              {editingMemberId !== null && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-lg bg-slate-50 border border-slate-200">
                  {mAvatarDataUrl ? (
                    <img
                      src={mAvatarDataUrl}
                      alt={`Foto ${mName || 'anggota'}`}
                      className="w-16 h-16 rounded-full object-cover border-2 border-[#182B59]/20 shrink-0 bg-white"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-[#182B59] text-white font-semibold text-base flex items-center justify-center shrink-0 border-2 border-[#182B59]/20">
                      {getMemberInitials(mName)}
                    </div>
                  )}
                  <div className="space-y-1.5 min-w-0">
                    <div className="text-xs font-semibold text-slate-800">Foto Profil Anggota / Pengurus</div>
                    <p className="text-[11px] text-slate-500">
                      JPG, PNG, atau WEBP maksimal 1 MB. Tersinkron otomatis dengan Profil Saya dan Struktur Organisasi publik.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <label
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#182B59]/30 bg-white text-[#182B59] hover:bg-slate-100 cursor-pointer ${
                          mAvatarBusy ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>{mAvatarBusy ? 'Menyimpan...' : mAvatarDataUrl ? 'Ganti Foto' : 'Unggah Foto'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          disabled={mAvatarBusy}
                          onChange={handleMemberAvatarFileChange}
                        />
                      </label>
                      {mAvatarDataUrl && (
                        <button
                          type="button"
                          disabled={mAvatarBusy}
                          onClick={handleRemoveMemberAvatar}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Hapus Foto
                        </button>
                      )}
                    </div>
                    {mAvatarError && (
                      <p role="alert" className="text-[11px] text-red-700 font-medium">
                        {mAvatarError}
                      </p>
                    )}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="member-full-name" className="block text-xs font-medium mb-1">
                    Nama Lengkap
                  </label>
                  <input
                    id="member-full-name"
                    type="text"
                    required
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="member-unit" className="block text-xs font-medium mb-1">
                    Unit Penempatan
                  </label>
                  <select
                    id="member-unit"
                    value={mUnitId}
                    onChange={(e) => setMUnitId(Number(e.target.value))}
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
                  <label htmlFor="member-status" className="block text-xs font-medium mb-1">
                    Status Keanggotaan
                  </label>
                  <select
                    id="member-status"
                    value={mStatus}
                    onChange={(e) => setMStatus(e.target.value as typeof mStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="calon">Calon Anggota</option>
                    <option value="nonaktif">Nonaktif</option>
                    <option value="demisioner">Demisioner</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="member-official-no" className="block text-xs font-medium mb-1">
                    NIPP
                  </label>
                  <input
                    id="member-official-no"
                    type="text"
                    value={mOfficialNo}
                    onChange={(e) => setMOfficialNo(e.target.value)}
                    aria-invalid={Boolean(duplicateMemberConflict)}
                    placeholder="Contoh: 001 atau DPD9-2026-001 (unik)"
                    className={`w-full px-3 py-2 text-sm border rounded-md ${
                      duplicateMemberConflict ? 'border-red-500 bg-red-50' : 'border-slate-300'
                    }`}
                  />
                  {duplicateMemberConflict ? (
                    <p role="alert" className="mt-1 text-xs text-red-700 font-medium">
                      NIPP ini sudah dipakai oleh {duplicateMemberConflict.full_name} (
                      {getMemberDisplayCode(duplicateMemberConflict)}). Tidak boleh sama dengan yang sudah dibuat sebelumnya.
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Ditampilkan di kolom NIPP. Jika dikosongkan, sistem membuat NIPP otomatis.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Jabatan (Opsional)</label>
                  <input
                    type="text"
                    value={mJobPosition}
                    onChange={(e) => setMJobPosition(e.target.value)}
                    placeholder="Contoh: PPKP / Masinis Muda"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Kedudukan (Opsional)</label>
                  <input
                    type="text"
                    value={mKedudukan}
                    onChange={(e) => setMKedudukan(e.target.value)}
                    placeholder="Contoh: PUSDALOPKA / Stasiun Probolinggo"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Unit Kerja (Opsional)</label>
                  <input
                    type="text"
                    value={mWorkUnit}
                    onChange={(e) => setMWorkUnit(e.target.value)}
                    placeholder="Contoh: OPERASI, SARANA, JALAN REL"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Tanggal Lahir (Opsional)</label>
                  <input
                    type="date"
                    value={mBirthDate}
                    onChange={(e) => setMBirthDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Email Privat (Opsional)</label>
                  <input
                    type="email"
                    value={mEmail}
                    onChange={(e) => setMEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Telepon Privat (Opsional)</label>
                  <input
                    type="text"
                    value={mPhone}
                    onChange={(e) => setMPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              {mPublic && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium mb-1">Nama Tampilan Publik (Opsional)</label>
                    <input
                      type="text"
                      value={mPublicName}
                      onChange={(e) => setMPublicName(e.target.value)}
                      placeholder="Bila kosong memakai nama lengkap"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Bio Singkat Publik (Opsional)</label>
                    <input
                      type="text"
                      value={mBio}
                      onChange={(e) => setMBio(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-6 text-xs">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={mPublic} onChange={(e) => setMPublic(e.target.checked)} />
                  <span>Izinkan nama tampil di direktori publik</span>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={mDummy} onChange={(e) => setMDummy(e.target.checked)} />
                  <span>Tandai sebagai data contoh (dummy)</span>
                </label>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                >
                  {editingMemberId !== null ? 'Simpan Perubahan Anggota' : 'Simpan Profil Anggota'}
                </button>
                {editingMemberId !== null && (
                  <button
                    type="button"
                    onClick={resetMemberForm}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Batal
                  </button>
                )}
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {loading ? (
              <div className="p-8 text-sm text-slate-500">Memuat data anggota...</div>
            ) : sortedMembers.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                {searchQ.trim()
                  ? `Tidak ada anggota yang cocok dengan pencarian "${searchQ.trim()}".`
                  : 'Belum ada profil anggota dalam cakupan Anda. Gunakan tombol "Tambah Profil Anggota" untuk mencatat anggota pertama.'}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1160px] text-sm text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                      <tr>
                        <th className="px-4 py-3 font-medium whitespace-nowrap">No</th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('nipp')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan Nipp"
                          >
                            Nipp
                            {memberSort === 'nipp_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'nipp_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('name')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan Nama"
                          >
                            Nama
                            {memberSort === 'name_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'name_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('job')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan Jabatan"
                          >
                            Jabatan
                            {memberSort === 'job_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'job_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('kedudukan')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan Kedudukan"
                          >
                            Kedudukan
                            {memberSort === 'kedudukan_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'kedudukan_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('work_unit')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan Unit Kerja"
                          >
                            Unit Kerja
                            {memberSort === 'work_unit_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'work_unit_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('birth_date')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan Tgl Lahir"
                          >
                            Tgl Lahir
                            {memberSort === 'birth_date_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'birth_date_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleHeaderSort('unit_dpc')}
                            className="inline-flex items-center gap-1 hover:text-[#182B59] whitespace-nowrap"
                            aria-label="Urutkan berdasarkan DPC"
                          >
                            DPC
                            {memberSort === 'unit_dpc_asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : memberSort === 'unit_dpc_desc' ? (
                              <ArrowDown className="w-3.5 h-3.5 text-[#182B59]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        </th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium">Akun Login</th>
                        <th className="px-4 py-3 font-medium">Visibilitas</th>
                        {(canUpdateMember || canDeleteMember) && (
                          <th className="px-4 py-3 font-medium text-right">Aksi</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {paginatedMembers.map((m, idx) => {
                        const rowNo = (safeCurrentPage - 1) * MEMBERS_PAGE_SIZE + idx + 1;
                        return (
                          <React.Fragment key={m.id}>
                            <tr className="hover:bg-slate-50">
                              <td className="px-4 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                                {rowNo}
                              </td>
                              <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                                {getMemberDisplayCode(m)}
                              </td>
                              <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                                <div className="flex items-center gap-2.5">
                                  {m.avatar_data_url ? (
                                    <img
                                      src={m.avatar_data_url}
                                      alt={m.full_name}
                                      className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0 bg-slate-100"
                                    />
                                  ) : (
                                    <span
                                      aria-hidden="true"
                                      className="w-8 h-8 rounded-full bg-[#182B59] text-white text-[10px] font-semibold inline-flex items-center justify-center shrink-0"
                                    >
                                      {getMemberInitials(m.full_name)}
                                    </span>
                                  )}
                                  <span>
                                    {m.full_name}
                                    {m.is_dummy === 1 && <span className="ml-2 text-xs text-amber-700">(Dummy)</span>}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-xs text-slate-700">{m.job_position || '-'}</td>
                              <td className="px-4 py-3 text-xs text-slate-700">{m.kedudukan || '-'}</td>
                              <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{m.work_unit || '-'}</td>
                              <td className="px-4 py-3 text-xs font-mono text-slate-600 whitespace-nowrap">
                                {m.birth_date ? formatBirthDateDDMMYYYY(m.birth_date) : '-'}
                              </td>
                              <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{m.unit_name}</td>
                              <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{statusLabel(m.membership_status)}</td>
                              <td className="px-4 py-3 text-xs font-mono text-slate-600 whitespace-nowrap">
                                {m.account_username || 'Belum punya akun'}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                {canUpdateMember ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleMemberPublic(m)}
                                    className="text-xs font-medium text-[#182B59] hover:underline"
                                  >
                                    {m.is_public_profile === 1 ? 'Publik' : 'Privat'}
                                  </button>
                                ) : (
                                  <span className="text-xs text-slate-600">
                                    {m.is_public_profile === 1 ? 'Publik' : 'Privat'}
                                  </span>
                                )}
                              </td>
                              {(canUpdateMember || canDeleteMember) && (
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canUpdateMember && (
                                      <button
                                        type="button"
                                        aria-label={`Edit anggota ${m.full_name}`}
                                        onClick={() => startEditMember(m)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded hover:bg-slate-50"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        Edit
                                      </button>
                                    )}
                                    {canDeleteMember && (
                                      <button
                                        type="button"
                                        aria-label={`Hapus anggota ${m.full_name}`}
                                        onClick={() => setConfirmDeleteMemberId(m.id)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-red-200 text-red-700 rounded hover:bg-red-50"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        Hapus
                                      </button>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                            {confirmDeleteMemberId === m.id && (
                              <tr className="bg-red-50">
                                <td colSpan={canUpdateMember || canDeleteMember ? 12 : 11} className="px-4 py-3">
                                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                                    <span className="text-red-900">
                                      Hapus permanen profil anggota <strong>{m.full_name}</strong> ({getMemberDisplayCode(m)})? Penugasan jabatan terkait ikut terhapus; akun login (jika ada) hanya dilepas relasinya.
                                    </span>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        aria-label={`Konfirmasi hapus anggota ${m.full_name}`}
                                        onClick={() => handleDeleteMember(m)}
                                        className="px-3 py-1.5 bg-red-700 text-white font-medium rounded hover:bg-red-800"
                                      >
                                        Ya, Hapus Anggota
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteMemberId(null)}
                                        className="px-3 py-1.5 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                  <div>
                    Menampilkan{' '}
                    <span className="font-semibold text-slate-900">
                      {(safeCurrentPage - 1) * MEMBERS_PAGE_SIZE + 1}–
                      {Math.min(safeCurrentPage * MEMBERS_PAGE_SIZE, totalFilteredMembers)}
                    </span>{' '}
                    dari <span className="font-semibold text-slate-900">{totalFilteredMembers}</span> anggota
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      disabled={safeCurrentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:pointer-events-none"
                    >
                      Sebelumnya
                    </button>
                    {pageNumbers.map((item, idx) =>
                      item === 'ellipsis' ? (
                        <span key={`el-${idx}`} className="px-2 py-1 text-slate-400">
                          ...
                        </span>
                      ) : (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setCurrentPage(item)}
                          aria-current={item === safeCurrentPage ? 'page' : undefined}
                          className={`min-w-[30px] px-2.5 py-1.5 rounded border font-medium ${
                            item === safeCurrentPage
                              ? 'bg-[#182B59] text-white border-[#182B59]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {item}
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      disabled={safeCurrentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:pointer-events-none"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* PERIODS & APPOINTMENTS SUBTAB */}
      {subTab === 'periods' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Riwayat Periode Kepengurusan</h3>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    &gt; 1 thn
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    &lt; 6 bln
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-red-600" />
                    &lt; 3 bln
                  </span>
                </div>
              </div>
              <div className="divide-y divide-slate-200">
                {periods.map((p) => {
                  const indicator = getPeriodRemainingIndicator(p.end_date);
                  const periodUnitId = p.unit_id || 1;
                  const canManageThisPeriod =
                    canManagePeriods && (isGlobalDpd || assignedUnitIds.includes(periodUnitId));
                  const periodAppointments = appointments
                    .filter((a) => a.period_id === p.id)
                    .sort((a, b) => {
                      const ca = classifyBoardHierarchy({
                        id: a.id,
                        positionTitle: a.position_title,
                        positionGroup: a.position_group,
                      });
                      const cb = classifyBoardHierarchy({
                        id: b.id,
                        positionTitle: b.position_title,
                        positionGroup: b.position_group,
                      });
                      if (ca.rank !== cb.rank) return ca.rank - cb.rank;
                      return a.id - b.id;
                    });
                  const isExpanded = expandedPeriodIds.includes(p.id);

                  return (
                    <div key={p.id} className="py-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${indicator.dotClass}`}
                              title={indicator.label}
                              aria-label={`Indikator status periode: ${indicator.label}`}
                            />
                            <p className="text-sm font-medium text-slate-900">{p.name}</p>
                            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                              {p.unit_name || 'DPD 9 JEMBER'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            {formatTanggal(p.start_date)} – {formatTanggal(p.end_date)} · Status: {statusLabel(p.status)}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span
                              className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded border ${indicator.badgeClass}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${indicator.dotClass}`} />
                              {indicator.label}
                            </span>
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => togglePeriodExpanded(p.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#182B59] px-2.5 py-0.5 border border-slate-300 rounded hover:bg-slate-50"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5" />
                                  Tutup Pengurus ({periodAppointments.length})
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5" />
                                  Lihat Pengurus ({periodAppointments.length})
                                </>
                              )}
                            </button>
                          </div>
                          {p.notes && <p className="text-xs text-slate-600 pt-0.5">{p.notes}</p>}
                        </div>
                        {canManageThisPeriod && (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {p.status !== 'aktif' && (
                              <button
                                type="button"
                                onClick={() => handlePeriodStatus(p.id, 'aktif')}
                                className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                              >
                                Aktifkan
                              </button>
                            )}
                            {p.status === 'aktif' && (
                              <button
                                type="button"
                                onClick={() => handlePeriodStatus(p.id, 'selesai')}
                                className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                              >
                                Tandai Selesai
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Edit periode ${p.name}`}
                              onClick={() => startEditPeriod(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={p.status === 'aktif'}
                              title={
                                p.status === 'aktif'
                                  ? 'Periode aktif tidak dapat dihapus. Tandai selesai terlebih dahulu.'
                                  : 'Hapus periode'
                              }
                              aria-label={`Hapus periode ${p.name}`}
                              onClick={() => setConfirmDeletePeriodId(p.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3 h-3" />
                              Hapus
                            </button>
                          </div>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="mt-2 ml-1 border-l-2 border-[#182B59]/25 bg-slate-50/80 rounded-r-md p-3 space-y-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                            Susunan Pengurus ({p.unit_name || 'DPD 9 JEMBER'})
                          </p>
                          {periodAppointments.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Belum ada pengurus yang ditugaskan pada periode ini.
                            </p>
                          ) : (
                            <div className="divide-y divide-slate-200/80">
                              {periodAppointments.map((a, idx) => (
                                <div key={a.id} className="py-2 first:pt-0 last:pb-0 text-xs space-y-1.5">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <p className="font-medium text-slate-900">
                                        {idx + 1}. {a.position_title} — {a.full_name}
                                      </p>
                                      <p className="text-[11px] text-slate-500">
                                        {a.unit_name} · {statusLabel(a.status)} ·{' '}
                                        {a.is_public_visible === 1 ? 'Tampil di Portal Publik' : 'Internal'}
                                      </p>
                                    </div>
                                    {(canManagePeriods || canManageUnits) && (
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          aria-label={`Edit penugasan ${a.full_name} - ${a.position_title}`}
                                          onClick={() => startEditAppointment(a)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                        >
                                          <Pencil className="w-3 h-3" />
                                          Edit
                                        </button>
                                        <button
                                          type="button"
                                          aria-label={`Hapus penugasan ${a.full_name} - ${a.position_title}`}
                                          onClick={() => setConfirmDeleteAppointmentId(a.id)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-red-200 text-red-700 rounded hover:bg-red-50"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                          Hapus
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  {confirmDeleteAppointmentId === a.id && (
                                    <div className="bg-red-50 border border-red-200 rounded p-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                                      <span className="text-red-900">
                                        Hapus penugasan <strong>{a.position_title}</strong> milik {a.full_name}?
                                      </span>
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          aria-label={`Konfirmasi hapus penugasan ${a.full_name} - ${a.position_title}`}
                                          onClick={() => handleDeleteAppointment(a)}
                                          className="px-2 py-0.5 bg-red-700 text-white rounded hover:bg-red-800"
                                        >
                                          Ya, Hapus
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteAppointmentId(null)}
                                          className="px-2 py-0.5 bg-white border border-slate-300 rounded"
                                        >
                                          Batal
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {confirmDeletePeriodId === p.id && (
                        <div className="bg-red-50 border border-red-200 rounded p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-red-900">
                            Hapus periode <strong>{p.name}</strong>? Penugasan jabatan pada periode ini ikut terhapus.
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label={`Konfirmasi hapus periode ${p.name}`}
                              onClick={() => handleDeletePeriod(p)}
                              className="px-2.5 py-1 bg-red-700 text-white rounded hover:bg-red-800"
                            >
                              Ya, Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePeriodId(null)}
                              className="px-2.5 py-1 bg-white border border-slate-300 rounded"
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">

            {(canManagePeriods || canManageUnits) && appointmentMemberOptions.length > 0 && (
              <form onSubmit={handleSubmitAppointment} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">
                    {editingAppointmentId !== null ? `Edit Penugasan Jabatan` : 'Catat Penugasan Jabatan'}
                  </h3>
                  {editingAppointmentId !== null && (
                    <button
                      type="button"
                      onClick={resetAppointmentForm}
                      className="text-xs text-slate-600 hover:underline"
                    >
                      Batal Edit
                    </button>
                  )}
                </div>
                <SearchableMemberSelect
                  ariaLabel="Pilih anggota penugasan"
                  members={appointmentMemberOptions}
                  value={appMemberId}
                  onChange={setAppMemberId}
                  placeholder="Pilih atau cari nama / NIPP anggota..."
                />
                <div className="grid grid-cols-2 gap-3">
                  <select
                    aria-label="Unit penugasan"
                    value={appUnitId}
                    onChange={(e) => setAppUnitId(Number(e.target.value))}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Periode penugasan"
                    value={appPeriodId}
                    onChange={(e) => setAppPeriodId(Number(e.target.value))}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {periods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  required
                  aria-label="Nama jabatan"
                  value={appTitle}
                  onChange={(e) => setAppTitle(e.target.value)}
                  placeholder="Nama jabatan (mis. Pengurus Sekretariat)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <div className="grid grid-cols-2 gap-3">
                  <select
                    aria-label="Kelompok jabatan"
                    value={appGroup}
                    onChange={(e) => setAppGroup(e.target.value as AppointmentRow['position_group'])}
                    className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="ketua">Ketua</option>
                    <option value="wakil_ketua">Wakil Ketua</option>
                    <option value="sekretaris">Sekretaris</option>
                    <option value="bendahara">Bendahara</option>
                    <option value="pengurus">Pengurus</option>
                  </select>
                  {editingAppointmentId !== null && (
                    <select
                      aria-label="Status penugasan"
                      value={appStatus}
                      onChange={(e) => setAppStatus(e.target.value as 'aktif' | 'selesai')}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                    >
                      <option value="aktif">Aktif</option>
                      <option value="selesai">Selesai</option>
                    </select>
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={appPublic} onChange={(e) => setAppPublic(e.target.checked)} />
                  <span>Tampilkan pada struktur organisasi portal publik</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                  >
                    {editingAppointmentId !== null ? 'Simpan Perubahan Penugasan' : 'Simpan Penugasan'}
                  </button>
                  {editingAppointmentId !== null && (
                    <button
                      type="button"
                      onClick={resetAppointmentForm}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Batal
                    </button>
                  )}
                </div>
              </form>
            )}

            {canManagePeriods && (
              <form onSubmit={handleSubmitPeriod} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">
                    {editingPeriodId !== null ? `Edit Periode: ${pName}` : 'Tambah Periode Baru'}
                  </h3>
                  {editingPeriodId !== null && (
                    <button type="button" onClick={resetPeriodForm} className="text-xs text-slate-600 hover:underline">
                      Batal Edit
                    </button>
                  )}
                </div>
                <div>
                  <label className="block text-xs mb-1">Unit Organisasi (DPD / DPC)</label>
                  <select
                    aria-label="Unit periode kepengurusan"
                    value={pUnitId}
                    onChange={(e) => setPUnitId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    {units
                      .filter((u) => isGlobalDpd || assignedUnitIds.includes(u.id))
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.unit_type})
                        </option>
                      ))}
                  </select>
                </div>
                <input
                  type="text"
                  required
                  aria-label="Nama periode"
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="Nama periode (mis. Periode Bakti 2027-2030)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs mb-1">Tanggal Mulai</label>
                    <input
                      type="date"
                      required
                      value={pStart}
                      onChange={(e) => setPStart(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs mb-1">Tanggal Selesai</label>
                    <input
                      type="date"
                      required
                      value={pEnd}
                      onChange={(e) => setPEnd(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
                <input
                  type="text"
                  value={pNotes}
                  onChange={(e) => setPNotes(e.target.value)}
                  placeholder="Catatan periode (opsional)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                  >
                    {editingPeriodId !== null ? 'Simpan Perubahan Periode' : 'Simpan Periode (Draf)'}
                  </button>
                  {editingPeriodId !== null && (
                    <button
                      type="button"
                      onClick={resetPeriodForm}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Batal
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* UNITS SUBTAB */}
      {subTab === 'units' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {units.map((u) => {
              const canEditThisUnit = canManageUnits && (isGlobalDpd || assignedUnitIds.includes(u.id));
              const canDeleteThisUnit = canManageUnits && isGlobalDpd && u.unit_type === 'DPC';
              return (
                <div key={u.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-slate-900">{u.name}</p>
                      <span className="text-xs font-mono text-slate-500">
                        {u.unit_type} · {u.code}
                      </span>
                    </div>
                    {(canEditThisUnit || canDeleteThisUnit) && (
                      <div className="flex items-center gap-1.5 text-xs">
                        {canEditThisUnit && (
                          <button
                            type="button"
                            aria-label={`Edit unit ${u.name}`}
                            onClick={() => startEditUnit(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                        )}
                        {canDeleteThisUnit && (
                          <button
                            type="button"
                            aria-label={`Hapus unit ${u.name}`}
                            onClick={() => setConfirmDeleteUnitId(u.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            Hapus
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {u.description && <p className="text-xs text-slate-600">{u.description}</p>}
                  <p className="text-xs text-slate-500">
                    {u.address_placeholder || 'Wilayah kerja belum diisi'} · Status: {statusLabel(u.status)} ·{' '}
                    {u.is_public_visible === 1 ? 'Tampil di Portal Publik' : 'Privat'}
                  </p>
                  {confirmDeleteUnitId === u.id && (
                    <div className="bg-red-50 border border-red-200 rounded p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-red-900">
                        Hapus unit <strong>{u.name}</strong>? Unit hanya dapat dihapus bila belum memiliki data anggota, konten, keuangan, surat, atau rapat.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Konfirmasi hapus unit ${u.name}`}
                          onClick={() => handleDeleteUnit(u)}
                          className="px-2.5 py-1 bg-red-700 text-white rounded hover:bg-red-800"
                        >
                          Ya, Hapus Unit
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteUnitId(null)}
                          className="px-2.5 py-1 bg-white border border-slate-300 rounded"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {canManageUnits && (isGlobalDpd || editingUnitId !== null) && (
            <form onSubmit={handleSubmitUnit} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3 h-fit">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  {editingUnitId !== null ? `Edit Unit: ${uName}` : 'Tambah Unit DPC'}
                </h3>
                {editingUnitId !== null && (
                  <button type="button" onClick={resetUnitForm} className="text-xs text-slate-600 hover:underline">
                    Batal Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Kode Unit</label>
                  <input
                    type="text"
                    required
                    value={uCode}
                    onChange={(e) => setUCode(e.target.value)}
                    placeholder="DPC-WILAYAH-X"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Status Unit</label>
                  <select
                    value={uStatus}
                    onChange={(e) => setUStatus(e.target.value as typeof uStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="nonaktif">Nonaktif</option>
                    <option value="placeholder">Placeholder</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Nama Unit / DPC</label>
                <input
                  type="text"
                  required
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  placeholder="DPC Kecamatan ..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Wilayah Kerja</label>
                <input
                  type="text"
                  value={uAddr}
                  onChange={(e) => setUAddr(e.target.value)}
                  placeholder="Contoh: Stasiun / Kecamatan ..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Kontak / Email</label>
                <input
                  type="text"
                  value={uContact}
                  onChange={(e) => setUContact(e.target.value)}
                  placeholder="Contoh: 08xx / email@unit.org"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Deskripsi Singkat (Opsional)</label>
                <textarea
                  rows={2}
                  value={uDesc}
                  onChange={(e) => setUDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={uPublic} onChange={(e) => setUPublic(e.target.checked)} />
                <span>Tampilkan di Portal Publik</span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
                >
                  {editingUnitId !== null ? 'Simpan Perubahan Unit' : 'Tambah Unit DPC'}
                </button>
                {editingUnitId !== null && (
                  <button
                    type="button"
                    onClick={resetUnitForm}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Batal
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
