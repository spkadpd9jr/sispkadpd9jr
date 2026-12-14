import React, { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, Pencil, Plus, Shield, Trash2, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { getMemberDisplayCode } from '../../shared/memberCode';
import type { AuthUser, OrganizationalUnit } from '../../shared/types';
import { SearchableMemberSelect } from './SearchableMemberSelect';

interface AccountRoleItem {
  id: number;
  role_code: string;
  role_name: string;
  unit_id: number | null;
  unit_name: string | null;
}

interface AccountRow {
  id: number;
  username: string;
  email: string | null;
  status: 'diundang' | 'aktif' | 'nonaktif';
  member_id: number | null;
  member_name: string | null;
  member_code?: string | null;
  primary_unit_id: number | null;
  primary_unit_name: string | null;
  roles: AccountRoleItem[];
}

interface MemberLinkOption {
  id: number;
  full_name: string;
  internal_code: string;
  official_number_placeholder: string | null;
  unit_name: string;
  account_id?: number | null;
  account_username: string | null;
}

interface RoleDef {
  id: number;
  code: string;
  name: string;
  description: string;
  permissions: string[];
}

interface PermDef {
  id: number;
  code: string;
  module: string;
  description: string;
}

interface Props {
  user: AuthUser;
}

function cleanRoleLabel(name: string): string {
  return name.replace(/\s*\(Placeholder(?:\s+Jabatan)?\)\s*/gi, ' ').trim();
}

export function AccountsRbacPanel({ user }: Props) {
  const [subTab, setSubTab] = useState<'accounts' | 'rbac'>('accounts');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [roles, setRoles] = useState<RoleDef[]>([]);
  const [allPerms, setAllPerms] = useState<PermDef[]>([]);
  const [units, setUnits] = useState<OrganizationalUnit[]>([]);
  const [members, setMembers] = useState<MemberLinkOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [issuedTokenInfo, setIssuedTokenInfo] = useState<{ username: string; resetToken: string } | null>(null);

  // Create account form
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showCreatePass, setShowCreatePass] = useState(false);
  const [roleCode, setRoleCode] = useState('anggota');
  const [unitId, setUnitId] = useState<number>(1);
  const [memberId, setMemberId] = useState<string>('');

  // Edit account form
  const [editingAccId, setEditingAccId] = useState<number | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [showEditPass, setShowEditPass] = useState(false);
  const [editUnitId, setEditUnitId] = useState<number>(1);
  const [editMemberId, setEditMemberId] = useState<string>('');
  const [editStatus, setEditStatus] = useState<'diundang' | 'aktif' | 'nonaktif'>('aktif');

  // Delete account confirmation
  const [confirmDeleteAccId, setConfirmDeleteAccId] = useState<number | null>(null);

  // Role assignment add / edit per account
  const [addRoleUserId, setAddRoleUserId] = useState<number | null>(null);
  const [addRoleCode, setAddRoleCode] = useState('anggota');
  const [addRoleUnitId, setAddRoleUnitId] = useState<number>(1);
  const [editingAssignment, setEditingAssignment] = useState<{
    userId: number;
    assignmentId: number;
    roleCode: string;
    unitId: string;
  } | null>(null);

  // Role permission editor
  const [editingRoleId, setEditingRoleId] = useState<number | null>(null);
  const [editingPerms, setEditingPerms] = useState<string[]>([]);

  const canManageAccounts = user.permissions.includes('accounts:manage');
  const canManageRbac = user.permissions.includes('rbac:manage');

  async function loadAll() {
    setLoading(true);
    try {
      const [accRes, rbacRes, unitRes, memRes] = await Promise.all([
        apiRequest<{ accounts: AccountRow[] }>('/api/internal/accounts'),
        apiRequest<{ roles: RoleDef[]; allPermissions: PermDef[] }>('/api/internal/rbac/roles'),
        apiRequest<{ units: OrganizationalUnit[] }>('/api/internal/units'),
        user.permissions.includes('members:view')
          ? apiRequest<{ members: MemberLinkOption[] }>('/api/internal/members')
          : Promise.resolve({ members: [] }),
      ]);
      setAccounts(accRes.accounts);
      setRoles(rbacRes.roles.map((r) => ({ ...r, name: cleanRoleLabel(r.name) })));
      setAllPerms(rbacRes.allPermissions);
      setUnits(unitRes.units);
      setMembers(memRes.members);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memuat akun & RBAC.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCreateAccount(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/internal/accounts', {
        method: 'POST',
        body: {
          username,
          email,
          password,
          member_id: memberId ? Number(memberId) : null,
          primary_unit_id: unitId,
          role_code: roleCode,
          role_unit_id: unitId,
        },
      });
      setUsername('');
      setEmail('');
      setPassword('');
      setMemberId('');
      setFeedback({ type: 'ok', msg: 'Akun login baru berhasil dibuat dan diberikan peran.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal membuat akun.' });
    }
  }

  function startEditAccount(acc: AccountRow) {
    setEditingAccId(acc.id);
    setEditUsername(acc.username);
    setEditEmail(acc.email || '');
    setEditPassword('');
    setShowEditPass(false);
    setEditUnitId(acc.primary_unit_id || 1);
    setEditMemberId(acc.member_id ? String(acc.member_id) : '');
    setEditStatus(acc.status);
    setConfirmDeleteAccId(null);
  }

  async function handleSaveEditAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAccId) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/accounts/${editingAccId}`, {
        method: 'PUT',
        body: {
          username: editUsername,
          email: editEmail,
          password: editPassword.trim() ? editPassword : '',
          member_id: editMemberId ? Number(editMemberId) : null,
          primary_unit_id: editUnitId,
          status: editStatus,
        },
      });
      setEditingAccId(null);
      setFeedback({ type: 'ok', msg: 'Data akun pengguna berhasil diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui akun.' });
    }
  }

  async function handleDeleteAccount(acc: AccountRow) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/accounts/${acc.id}`, { method: 'DELETE' });
      setConfirmDeleteAccId(null);
      if (editingAccId === acc.id) setEditingAccId(null);
      setFeedback({ type: 'ok', msg: `Akun "${acc.username}" berhasil dihapus.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menghapus akun.' });
    }
  }

  async function handleToggleStatus(acc: AccountRow) {
    const next = acc.status === 'aktif' ? 'nonaktif' : 'aktif';
    try {
      await apiRequest(`/api/internal/accounts/${acc.id}/status`, {
        method: 'PATCH',
        body: { status: next },
      });
      setFeedback({ type: 'ok', msg: `Status akun ${acc.username} diubah menjadi ${next}.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengubah status akun.' });
    }
  }

  async function handleIssueResetToken(acc: AccountRow) {
    setFeedback(null);
    try {
      const res = await apiRequest<{ username: string; resetToken: string }>(
        `/api/internal/accounts/${acc.id}/reset-token`,
        { method: 'POST' }
      );
      setIssuedTokenInfo(res);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menerbitkan token reset.' });
    }
  }

  async function handleAddRoleToUser(accId: number, newRoleCode: string, newUnitId: number | null) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/accounts/${accId}/roles`, {
        method: 'POST',
        body: { role_code: newRoleCode, unit_id: newUnitId },
      });
      setAddRoleUserId(null);
      setFeedback({ type: 'ok', msg: 'Penugasan peran baru berhasil ditambahkan.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal menambah penugasan peran.' });
    }
  }

  async function handleUpdateRoleAssignment(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAssignment) return;
    setFeedback(null);
    try {
      await apiRequest(
        `/api/internal/accounts/${editingAssignment.userId}/roles/${editingAssignment.assignmentId}`,
        {
          method: 'PUT',
          body: {
            role_code: editingAssignment.roleCode,
            unit_id: editingAssignment.unitId ? Number(editingAssignment.unitId) : null,
          },
        }
      );
      setEditingAssignment(null);
      setFeedback({ type: 'ok', msg: 'Penugasan peran berhasil diperbarui.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mengubah penugasan peran.' });
    }
  }

  async function handleDeleteRoleAssignment(userId: number, roleItem: AccountRoleItem) {
    setFeedback(null);
    try {
      await apiRequest(`/api/internal/accounts/${userId}/roles/${roleItem.id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', msg: `Peran "${cleanRoleLabel(roleItem.role_name)}" dicabut dari akun.` });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal mencabut peran.' });
    }
  }

  async function handleSaveRolePerms(e: React.FormEvent) {
    e.preventDefault();
    if (!editingRoleId) return;
    try {
      await apiRequest(`/api/internal/rbac/roles/${editingRoleId}/permissions`, {
        method: 'PUT',
        body: { permissionCodes: editingPerms },
      });
      setEditingRoleId(null);
      setFeedback({ type: 'ok', msg: 'Izin granular peran berhasil diperbarui dan dicatat di audit log.' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Gagal memperbarui izin peran.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        <button
          type="button"
          onClick={() => setSubTab('accounts')}
          className={`px-3 py-1.5 text-xs font-medium rounded ${
            subTab === 'accounts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Akun Pengguna &amp; Penugasan Peran
        </button>
        {canManageRbac && (
          <button
            type="button"
            onClick={() => setSubTab('rbac')}
            className={`px-3 py-1.5 text-xs font-medium rounded ${
              subTab === 'rbac' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Matriks Peran &amp; Izin (RBAC)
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

      {issuedTokenInfo && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm space-y-1">
          <p className="font-semibold text-amber-950">
            Token Pemulihan Satu Kali untuk "{issuedTokenInfo.username}"
          </p>
          <p className="font-mono text-xs bg-white border border-amber-200 px-3 py-2 rounded break-all">
            {issuedTokenInfo.resetToken}
          </p>
          <p className="text-xs text-amber-900">
            Serahkan secara privat kepada pemilik akun. Berlaku 24 jam dan otomatis hangus setelah dipakai.
          </p>
        </div>
      )}

      {subTab === 'accounts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
            {loading ? (
              <div className="p-6 text-sm text-slate-500">Memuat daftar akun...</div>
            ) : (
              <div className="divide-y divide-slate-200">
                {accounts.map((acc) => {
                  const isEditingThis = editingAccId === acc.id;
                  const isConfirmDelete = confirmDeleteAccId === acc.id;
                  const isSelf = acc.id === user.id;

                  return (
                    <div key={acc.id} className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-semibold text-slate-900 text-sm">
                            {acc.username}{' '}
                            <span className="font-normal text-xs text-slate-500">
                              · {acc.primary_unit_name || 'Lintas Unit'} · Status:{' '}
                              <span
                                className={
                                  acc.status === 'aktif'
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-slate-600 font-medium'
                                }
                              >
                                {acc.status}
                              </span>
                              {acc.email ? ` · ${acc.email}` : ''}
                            </span>
                          </p>
                          {acc.member_name && (
                            <p className="text-xs text-slate-600">
                              Tautan Anggota: {acc.member_name} ({acc.member_code || '-'})
                            </p>
                          )}
                        </div>

                        {canManageAccounts && (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <button
                              type="button"
                              aria-label={`Edit akun ${acc.username}`}
                              onClick={() => (isEditingThis ? setEditingAccId(null) : startEditAccount(acc))}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 text-slate-700"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              {isEditingThis ? 'Batal Edit' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleIssueResetToken(acc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 text-slate-700"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Token Reset
                            </button>
                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(acc)}
                                  className="px-2.5 py-1 border border-slate-300 rounded hover:bg-slate-50 text-slate-700"
                                >
                                  {acc.status === 'aktif' ? 'Nonaktifkan' : 'Aktifkan'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Hapus akun ${acc.username}`}
                                  onClick={() =>
                                    setConfirmDeleteAccId(isConfirmDelete ? null : acc.id)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Hapus
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {isConfirmDelete && (
                        <div className="bg-red-50 border border-red-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-red-900">
                            Hapus permanen akun <strong>{acc.username}</strong>? Sesi aktif akan diputus.
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDeleteAccount(acc)}
                              className="px-3 py-1 bg-red-700 text-white font-medium rounded hover:bg-red-800"
                            >
                              Ya, Hapus Akun
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAccId(null)}
                              className="px-3 py-1 border border-slate-300 bg-white rounded text-slate-700 hover:bg-slate-50"
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      )}

                      {isEditingThis && (
                        <form
                          onSubmit={handleSaveEditAccount}
                          className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-3 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900">
                              Edit Akun Pengguna: {acc.username}
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingAccId(null)}
                              className="text-slate-500 hover:text-slate-800"
                            >
                              Tutup
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block font-medium mb-1">Nama Pengguna</label>
                              <input
                                type="text"
                                required
                                minLength={3}
                                value={editUsername}
                                onChange={(e) => setEditUsername(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded"
                              />
                            </div>
                            <div>
                              <label className="block font-medium mb-1">Email (Opsional)</label>
                              <input
                                type="email"
                                value={editEmail}
                                onChange={(e) => setEditEmail(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded"
                              />
                            </div>
                            <div>
                              <label className="block font-medium mb-1">Unit Utama</label>
                              <select
                                value={editUnitId}
                                onChange={(e) => setEditUnitId(Number(e.target.value))}
                                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded"
                              >
                                {units.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block font-medium mb-1">Status Akun</label>
                              <select
                                value={editStatus}
                                disabled={isSelf}
                                onChange={(e) =>
                                  setEditStatus(e.target.value as 'diundang' | 'aktif' | 'nonaktif')
                                }
                                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded disabled:opacity-60"
                              >
                                <option value="aktif">Aktif</option>
                                <option value="diundang">Diundang</option>
                                <option value="nonaktif">Nonaktif</option>
                              </select>
                            </div>
                            <div>
                              <label className="block font-medium mb-1">Tautkan Anggota / NIPP</label>
                              <select
                                value={editMemberId}
                                onChange={(e) => setEditMemberId(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded"
                              >
                                <option value="">Tidak ditautkan</option>
                                {members
                                  .filter((m) => !m.account_username || m.id === acc.member_id)
                                  .map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {getMemberDisplayCode(m)} — {m.full_name}
                                    </option>
                                  ))}
                              </select>
                            </div>
                            <div>
                              <label className="block font-medium mb-1">
                                Kata Sandi Baru (Kosongkan jika tetap)
                              </label>
                              <div className="relative">
                                <input
                                  type={showEditPass ? 'text' : 'password'}
                                  minLength={8}
                                  value={editPassword}
                                  onChange={(e) => setEditPassword(e.target.value)}
                                  placeholder="Minimal 8 karakter"
                                  className="w-full pl-2.5 pr-9 py-1.5 text-sm bg-white border border-slate-300 rounded"
                                />
                                <button
                                  type="button"
                                  aria-label={showEditPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                                  onClick={() => setShowEditPass((v) => !v)}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                                >
                                  {showEditPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#182B59] text-white font-medium rounded hover:bg-[#112044]"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Simpan Perubahan Akun
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAccId(null)}
                              className="px-3 py-1.5 border border-slate-300 bg-white rounded text-slate-700 hover:bg-slate-100"
                            >
                              Batal
                            </button>
                          </div>
                        </form>
                      )}

                      {/* Penugasan Peran section */}
                      <div className="bg-slate-50/70 border border-slate-200 rounded-md p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-700">Penugasan Peran</span>
                          {canManageRbac && (
                            <button
                              type="button"
                              onClick={() => {
                                if (addRoleUserId === acc.id) {
                                  setAddRoleUserId(null);
                                } else {
                                  setAddRoleUserId(acc.id);
                                  setAddRoleCode(roles[0]?.code || 'anggota');
                                  setAddRoleUnitId(acc.primary_unit_id || 1);
                                }
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#182B59] hover:underline"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {addRoleUserId === acc.id ? 'Tutup Form Peran' : 'Tambah Penugasan Peran'}
                            </button>
                          )}
                        </div>

                        {acc.roles.length === 0 ? (
                          <p className="text-xs text-slate-500">Belum ada penugasan peran.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {acc.roles.map((r) => {
                              const isEditingRoleRow =
                                editingAssignment?.userId === acc.id &&
                                editingAssignment?.assignmentId === r.id;
                              const isOwnSuperadmin = isSelf && r.role_code === 'superadmin';

                              return (
                                <div
                                  key={r.id}
                                  className="bg-white border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                                >
                                  {isEditingRoleRow ? (
                                    <form
                                      onSubmit={handleUpdateRoleAssignment}
                                      className="flex flex-wrap items-center gap-2"
                                    >
                                      <select
                                        aria-label="Pilih Peran Baru"
                                        value={editingAssignment.roleCode}
                                        onChange={(e) =>
                                          setEditingAssignment((prev) =>
                                            prev ? { ...prev, roleCode: e.target.value } : null
                                          )
                                        }
                                        className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                                      >
                                        {roles.map((opt) => (
                                          <option key={opt.code} value={opt.code}>
                                            {cleanRoleLabel(opt.name)}
                                          </option>
                                        ))}
                                      </select>
                                      <select
                                        aria-label="Pilih Unit Penugasan"
                                        value={editingAssignment.unitId}
                                        onChange={(e) =>
                                          setEditingAssignment((prev) =>
                                            prev ? { ...prev, unitId: e.target.value } : null
                                          )
                                        }
                                        className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                                      >
                                        <option value="">Lintas Unit</option>
                                        {units.map((u) => (
                                          <option key={u.id} value={u.id}>
                                            {u.name}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="submit"
                                        className="px-2.5 py-1 bg-[#182B59] text-white rounded hover:bg-[#112044]"
                                      >
                                        Simpan
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingAssignment(null)}
                                        className="px-2 py-1 border border-slate-300 rounded text-slate-600 hover:bg-slate-50"
                                      >
                                        Batal
                                      </button>
                                    </form>
                                  ) : (
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-slate-800">
                                        <strong>{cleanRoleLabel(r.role_name)}</strong>
                                        <span className="text-slate-500">
                                          {' '}
                                          · {r.unit_name || 'Lintas Unit'}
                                        </span>
                                      </span>
                                      {canManageRbac && (
                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            aria-label={`Edit peran ${cleanRoleLabel(r.role_name)} untuk ${acc.username}`}
                                            disabled={isOwnSuperadmin}
                                            title={
                                              isOwnSuperadmin
                                                ? 'Peran superadmin aktif sendiri tidak dapat diturunkan'
                                                : 'Ubah penugasan peran'
                                            }
                                            onClick={() =>
                                              setEditingAssignment({
                                                userId: acc.id,
                                                assignmentId: r.id,
                                                roleCode: r.role_code,
                                                unitId: r.unit_id ? String(r.unit_id) : '',
                                              })
                                            }
                                            className="inline-flex items-center gap-1 text-slate-600 hover:text-[#182B59] disabled:opacity-40"
                                          >
                                            <Pencil className="w-3 h-3" />
                                            Edit
                                          </button>
                                          <button
                                            type="button"
                                            aria-label={`Hapus peran ${cleanRoleLabel(r.role_name)} untuk ${acc.username}`}
                                            disabled={isOwnSuperadmin}
                                            title={
                                              isOwnSuperadmin
                                                ? 'Peran superadmin aktif sendiri tidak dapat dicabut'
                                                : 'Hapus penugasan peran'
                                            }
                                            onClick={() => handleDeleteRoleAssignment(acc.id, r)}
                                            className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 disabled:opacity-40"
                                          >
                                            <X className="w-3 h-3" />
                                            Hapus
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {canManageRbac && addRoleUserId === acc.id && (
                          <div className="pt-1 flex flex-wrap items-center gap-2 text-xs">
                            <select
                              aria-label="Peran Tambahan"
                              value={addRoleCode}
                              onChange={(e) => setAddRoleCode(e.target.value)}
                              className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                            >
                              {roles.map((opt) => (
                                <option key={opt.code} value={opt.code}>
                                  {cleanRoleLabel(opt.name)}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label="Unit Peran Tambahan"
                              value={addRoleUnitId}
                              onChange={(e) => setAddRoleUnitId(Number(e.target.value))}
                              className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                            >
                              {units.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleAddRoleToUser(acc.id, addRoleCode, addRoleUnitId)}
                              className="px-3 py-1.5 bg-[#182B59] text-white font-medium rounded hover:bg-[#112044]"
                            >
                              Tetapkan Peran
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {canManageAccounts && (
            <form onSubmit={handleCreateAccount} className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#182B59]" />
                Buat Akun Login Baru
              </h3>
              <div>
                <label htmlFor="create-acc-username" className="block text-xs font-medium mb-1">
                  Nama Pengguna
                </label>
                <input
                  id="create-acc-username"
                  type="text"
                  required
                  minLength={3}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="create-acc-email" className="block text-xs font-medium mb-1">
                  Email (Opsional)
                </label>
                <input
                  id="create-acc-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="create-acc-password" className="block text-xs font-medium mb-1">
                  Kata Sandi Awal (Min. 8 karakter)
                </label>
                <div className="relative">
                  <input
                    id="create-acc-password"
                    type={showCreatePass ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-3 pr-9 py-2 text-sm border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    aria-label={showCreatePass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    onClick={() => setShowCreatePass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                  >
                    {showCreatePass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="create-acc-role" className="block text-xs font-medium mb-1">
                  Peran Utama
                </label>
                <select
                  id="create-acc-role"
                  aria-label="Peran Utama"
                  value={roleCode}
                  onChange={(e) => setRoleCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                >
                  {roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {cleanRoleLabel(r.name)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="create-acc-unit" className="block text-xs font-medium mb-1">
                  Cakupan Unit
                </label>
                <select
                  id="create-acc-unit"
                  aria-label="Cakupan Unit"
                  value={unitId}
                  onChange={(e) => setUnitId(Number(e.target.value))}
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
                <label htmlFor="create-acc-member" className="block text-xs font-medium mb-1">
                  Tautkan Profil Anggota / NIPP (Opsional)
                </label>
                <SearchableMemberSelect
                  id="create-acc-member"
                  ariaLabel="Tautkan Profil Anggota"
                  members={members.filter((m) => !m.account_username)}
                  value={memberId ? Number(memberId) : 0}
                  onChange={(id) => setMemberId(id > 0 ? String(id) : '')}
                  allowEmpty
                  emptyLabel="Tidak ditautkan ke profil anggota"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
              >
                Buat Akun &amp; Tetapkan Peran
              </button>
            </form>
          )}
        </div>
      )}

      {subTab === 'rbac' && canManageRbac && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {roles.map((r) => (
              <div key={r.id} className="p-4 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-[#182B59]" />
                    {cleanRoleLabel(r.name)}
                  </p>
                  <p className="text-xs text-slate-600">{r.description}</p>
                  <p className="text-xs font-mono text-slate-500">
                    {r.permissions.length} izin aktif
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRoleId(r.id);
                    setEditingPerms(r.permissions);
                  }}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 shrink-0"
                >
                  Ubah Izin
                </button>
              </div>
            ))}
          </div>

          {editingRoleId && (
            <form onSubmit={handleSaveRolePerms} className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  Atur Izin Granular: {cleanRoleLabel(roles.find((r) => r.id === editingRoleId)?.name || '')}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingRoleId(null)}
                  className="text-xs text-slate-500 hover:underline"
                >
                  Batal
                </button>
              </div>
              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded p-3 space-y-1">
                {allPerms.map((p) => {
                  const checked = editingPerms.includes(p.code);
                  return (
                    <label key={p.id} className="flex items-start gap-2.5 py-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setEditingPerms((prev) => [...prev, p.code]);
                          } else {
                            setEditingPerms((prev) => prev.filter((x) => x !== p.code));
                          }
                        }}
                        className="mt-0.5 accent-[#182B59]"
                      />
                      <span>
                        <strong className="font-mono text-slate-900">{p.code}</strong>
                        <span className="block text-slate-500">{p.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044]"
              >
                Simpan Perubahan Izin
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
