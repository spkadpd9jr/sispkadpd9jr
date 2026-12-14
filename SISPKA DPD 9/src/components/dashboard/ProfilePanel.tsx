import React, { useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  KeyRound,
  Lock,
  Save,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { MAX_PORTAL_IMAGE_BYTES } from '../../shared/portalVisual';
import type { AuthUser } from '../../shared/types';

interface MemberProfile {
  id: number;
  internal_code: string;
  official_number_placeholder: string | null;
  full_name: string;
  unit_id: number;
  membership_status: string;
  join_date: string | null;
  email_private: string | null;
  phone_private: string | null;
  address_private: string | null;
  job_position: string | null;
  birth_date: string | null;
  work_unit: string | null;
  unit_name: string | null;
  unit_code: string | null;
}

interface Props {
  user: AuthUser;
  onUserUpdated: (nextUser: AuthUser) => void;
}

type ProfileSection = 'biodata' | 'foto' | 'keamanan';

function readAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      reject(new Error('Format foto profil harus JPG, PNG, atau WEBP.'));
      return;
    }
    if (file.size > MAX_PORTAL_IMAGE_BYTES) {
      reject(new Error('Ukuran foto profil maksimal 1 MB. Silakan pilih file yang lebih kecil.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(file);
  });
}

export function ProfilePanel({ user, onUserUpdated }: Props) {
  const [section, setSection] = useState<ProfileSection>('biodata');
  const [loading, setLoading] = useState(true);
  const [member, setMember] = useState<MemberProfile | null>(null);

  // Biodata form state
  const [fullName, setFullName] = useState(user.memberName || '');
  const [email, setEmail] = useState(user.email || '');
  const [phone, setPhone] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [workUnit, setWorkUnit] = useState('');
  const [jobPosition, setJobPosition] = useState('');
  const [address, setAddress] = useState('');
  const [savingBiodata, setSavingBiodata] = useState(false);
  const [biodataMsg, setBiodataMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Avatar state
  const [avatarDraft, setAvatarDraft] = useState<string | null>(user.avatarDataUrl || null);
  const [avatarDirty, setAvatarDirty] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [avatarMsg, setAvatarMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiRequest<{ user: AuthUser; member: MemberProfile | null }>('/api/auth/profile');
        if (cancelled) return;
        setMember(res.member);
        setEmail(res.user.email || '');
        setAvatarDraft(res.user.avatarDataUrl || null);
        setAvatarDirty(false);
        if (res.member) {
          setFullName(res.member.full_name || '');
          setPhone(res.member.phone_private || '');
          setBirthDate(res.member.birth_date || '');
          setWorkUnit(res.member.work_unit || '');
          setJobPosition(res.member.job_position || '');
          setAddress(res.member.address_private || '');
        }
        onUserUpdated(res.user);
      } catch (err) {
        if (!cancelled) {
          setBiodataMsg({
            type: 'err',
            text: err instanceof Error ? err.message : 'Gagal memuat profil akun.',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const displayName = member?.full_name || user.memberName || user.username;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || 'SP';
  const roleLabel = user.roles.map((r) => r.roleName).join(' · ') || 'Pengguna Internal';
  const unitLabel = member?.unit_name || user.primaryUnitName || 'Lintas Unit';
  const nippLabel = member?.official_number_placeholder || member?.internal_code || null;

  async function handleSaveBiodata(e: React.FormEvent) {
    e.preventDefault();
    setSavingBiodata(true);
    setBiodataMsg(null);
    try {
      const res = await apiRequest<{ user: AuthUser; member: MemberProfile | null }>(
        '/api/auth/profile',
        {
          method: 'PUT',
          body: {
            email,
            ...(member
              ? {
                  fullName,
                  phone,
                  birthDate,
                  workUnit,
                  jobPosition,
                  address,
                }
              : {}),
          },
        }
      );
      setMember(res.member);
      onUserUpdated(res.user);
      setBiodataMsg({
        type: 'ok',
        text: res.member
          ? 'Biodata berhasil disimpan dan otomatis tersinkron ke Data Anggota.'
          : 'Email akun berhasil diperbarui.',
      });
    } catch (err) {
      setBiodataMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan perubahan biodata.',
      });
    } finally {
      setSavingBiodata(false);
    }
  }

  async function handlePickAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarMsg(null);
    try {
      const dataUrl = await readAvatarFile(file);
      setAvatarDraft(dataUrl);
      setAvatarDirty(true);
    } catch (err) {
      setAvatarMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memuat foto profil.',
      });
      e.target.value = '';
    }
  }

  async function handleSaveAvatar() {
    setSavingAvatar(true);
    setAvatarMsg(null);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/profile/avatar', {
        method: 'PUT',
        body: { avatarDataUrl: avatarDraft },
      });
      onUserUpdated(res.user);
      setAvatarDraft(res.user.avatarDataUrl || null);
      setAvatarDirty(false);
      setAvatarMsg({
        type: 'ok',
        text: res.user.avatarDataUrl
          ? 'Foto profil berhasil disimpan secara permanen di Cloud SQL.'
          : 'Foto profil telah dihapus.',
      });
    } catch (err) {
      setAvatarMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan foto profil.',
      });
    } finally {
      setSavingAvatar(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdMsg(null);
    if (newPassword.length < 8) {
      setPwdMsg({ type: 'err', text: 'Kata sandi baru minimal 8 karakter.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdMsg({ type: 'err', text: 'Konfirmasi kata sandi baru tidak cocok.' });
      return;
    }
    setSavingPwd(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdMsg({
        type: 'ok',
        text: 'Kata sandi akun berhasil diperbarui. Gunakan kata sandi baru saat login berikutnya.',
      });
    } catch (err) {
      setPwdMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.',
      });
    } finally {
      setSavingPwd(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Profile Hero Summary */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0B1633] via-[#182B59] to-[#1E3A8A] text-white p-5 sm:p-7 shadow-lg shadow-[#0B1633]/12 border border-white/10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_90%_20%,rgba(56,189,248,0.22),transparent_48%),radial-gradient(circle_at_10%_100%,rgba(217,119,6,0.16),transparent_40%)]"
        />
        <div className="relative flex flex-col sm:flex-row sm:items-center gap-5">
          <div className="relative shrink-0 self-start">
            {avatarDraft ? (
              <img
                src={avatarDraft}
                alt={`Foto profil ${displayName}`}
                className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl object-cover ring-2 ring-white/30 bg-white shadow-lg"
              />
            ) : (
              <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#1E3A8A] text-white font-serif text-2xl sm:text-3xl font-semibold flex items-center justify-center ring-2 ring-white/25 shadow-lg">
                {initials}
              </div>
            )}
            <button
              type="button"
              onClick={() => setSection('foto')}
              aria-label="Ubah foto profil"
              className="absolute -bottom-2 -right-2 p-2 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white shadow-md ring-2 ring-[#0B1633] transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-serif text-xl sm:text-2xl font-semibold text-white truncate">
                {displayName}
              </h2>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-[#FCD34D]">
                {roleLabel}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-sky-100/90">
              @{user.username} · {unitLabel}
              {nippLabel ? ` · NIPP ${nippLabel}` : ''}
            </p>
            <p className="text-xs text-sky-200/80">
              Kelola biodata diri yang tersinkron langsung ke Data Anggota, foto profil permanen, serta keamanan kata sandi akun Anda.
            </p>
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 bg-white border border-slate-200/90 rounded-2xl shadow-xs w-fit max-w-full">
        {[
          { id: 'biodata' as ProfileSection, label: 'Biodata Diri', icon: <User className="w-4 h-4" /> },
          { id: 'foto' as ProfileSection, label: 'Foto Profil', icon: <Camera className="w-4 h-4" /> },
          { id: 'keamanan' as ProfileSection, label: 'Keamanan & Sandi', icon: <KeyRound className="w-4 h-4" /> },
        ].map((t) => {
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all ${
                active
                  ? 'bg-[#182B59] text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-[#182B59]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-64 bg-white/80 border border-slate-200 rounded-2xl animate-pulse" aria-busy="true" />
      ) : (
        <>
          {/* TAB 1: BIODATA DIRI */}
          {section === 'biodata' && (
            <form
              onSubmit={handleSaveBiodata}
              className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden"
            >
              <div className="px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#182B59]">Biodata Pemilik Akun</h3>
                  <p className="text-xs text-slate-500">
                    {member
                      ? 'Perubahan biodata di sini akan otomatis memperbarui data Anda di menu Manajemen Data (Data Anggota).'
                      : 'Akun ini belum tertaut ke profil anggota tertentu. Anda dapat memperbarui email akun di bawah ini.'}
                  </p>
                </div>
                {member && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-sky-50 text-[#0284C7] border border-sky-200 shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Tersinkron ke Data Anggota
                  </span>
                )}
              </div>

              <div className="p-5 sm:p-6 space-y-6">
                {biodataMsg && (
                  <div
                    role="alert"
                    className={`flex items-start gap-2 text-xs px-4 py-3 rounded-xl border ${
                      biodataMsg.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {biodataMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                    <span>{biodataMsg.text}</span>
                  </div>
                )}

                {/* Locked Official Identity Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 mb-1">
                      <Lock className="w-3 h-3" /> Nama Pengguna (Login)
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={user.username}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-600 cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 mb-1">
                      <Lock className="w-3 h-3" /> NIPP / Kode Anggota
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={nippLabel || 'Belum tertaut'}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-600 cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 mb-1">
                      <Lock className="w-3 h-3" /> Unit DPC &amp; Peran
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={`${unitLabel} · ${roleLabel}`}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-600 cursor-not-allowed"
                    />
                  </div>
                </div>

                {/* Editable Biodata Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {member && (
                    <div>
                      <label htmlFor="profile-fullname" className="block text-xs font-semibold text-slate-700 mb-1">
                        Nama Lengkap
                      </label>
                      <input
                        id="profile-fullname"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="profile-email" className="block text-xs font-semibold text-slate-700 mb-1">
                      Email
                    </label>
                    <input
                      id="profile-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nama@email.com"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                    />
                  </div>

                  {member && (
                    <>
                      <div>
                        <label htmlFor="profile-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                          Nomor HP / WhatsApp
                        </label>
                        <input
                          id="profile-phone"
                          type="text"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="08xxxxxxxxxx"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                        />
                      </div>

                      <div>
                        <label htmlFor="profile-birth" className="block text-xs font-semibold text-slate-700 mb-1">
                          Tanggal Lahir
                        </label>
                        <input
                          id="profile-birth"
                          type="date"
                          value={birthDate}
                          onChange={(e) => setBirthDate(e.target.value)}
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                        />
                      </div>

                      <div>
                        <label htmlFor="profile-workunit" className="block text-xs font-semibold text-slate-700 mb-1">
                          Unit Kerja
                        </label>
                        <input
                          id="profile-workunit"
                          type="text"
                          value={workUnit}
                          onChange={(e) => setWorkUnit(e.target.value)}
                          placeholder="Contoh: Stasiun Jember"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                        />
                      </div>

                      <div>
                        <label htmlFor="profile-job" className="block text-xs font-semibold text-slate-700 mb-1">
                          Posisi / Jabatan Pekerjaan
                        </label>
                        <input
                          id="profile-job"
                          type="text"
                          value={jobPosition}
                          onChange={(e) => setJobPosition(e.target.value)}
                          placeholder="Contoh: PPKA / Teknisi / Masinis"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label htmlFor="profile-address" className="block text-xs font-semibold text-slate-700 mb-1">
                          Alamat Domisili
                        </label>
                        <textarea
                          id="profile-address"
                          rows={2}
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="Alamat lengkap saat ini"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="px-5 sm:px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end">
                <button
                  type="submit"
                  disabled={savingBiodata}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#182B59] hover:bg-[#0B1633] rounded-xl transition-colors disabled:opacity-60 shadow-sm"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingBiodata ? 'Menyimpan...' : 'Simpan Biodata'}</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: FOTO PROFIL */}
          {section === 'foto' && (
            <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
              <div className="px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/70">
                <h3 className="text-sm font-semibold text-[#182B59]">Foto Profil Akun</h3>
                <p className="text-xs text-slate-500">
                  Format JPG, PNG, atau WEBP dengan ukuran maksimal 1 MB. Disimpan permanen di database Cloud SQL dan otomatis tampil di sidebar serta header dashboard.
                </p>
              </div>

              <div className="p-5 sm:p-6 space-y-5">
                {avatarMsg && (
                  <div
                    role="alert"
                    className={`flex items-start gap-2 text-xs px-4 py-3 rounded-xl border ${
                      avatarMsg.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {avatarMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                    <span>{avatarMsg.text}</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center gap-6">
                  <div className="shrink-0">
                    {avatarDraft ? (
                      <img
                        src={avatarDraft}
                        alt={`Pratinjau foto profil ${displayName}`}
                        className="h-32 w-32 rounded-2xl object-cover border border-slate-200 shadow-sm bg-slate-100"
                      />
                    ) : (
                      <div className="h-32 w-32 rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#182B59] text-white font-serif text-4xl font-semibold flex items-center justify-center shadow-sm">
                        {initials}
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-[#182B59] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-xl cursor-pointer transition-colors">
                        <Camera className="w-4 h-4 text-[#0284C7]" />
                        <span>Pilih Foto Baru</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handlePickAvatar}
                          className="sr-only"
                        />
                      </label>

                      {avatarDraft && (
                        <button
                          type="button"
                          onClick={() => {
                            setAvatarDraft(null);
                            setAvatarDirty(true);
                            setAvatarMsg(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Hapus Foto</span>
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      Disarankan foto rasio persegi (1:1) agar tampilan wajah proporsional di lingkaran avatar.
                    </p>
                  </div>
                </div>
              </div>

              <div className="px-5 sm:px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end">
                <button
                  type="button"
                  disabled={savingAvatar || !avatarDirty}
                  onClick={handleSaveAvatar}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#182B59] hover:bg-[#0B1633] rounded-xl transition-colors disabled:opacity-50 shadow-sm"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingAvatar ? 'Menyimpan...' : 'Simpan Foto Profil'}</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: KEAMANAN & UBAH PASSWORD */}
          {section === 'keamanan' && (
            <form
              onSubmit={handleChangePassword}
              className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden max-w-2xl"
            >
              <div className="px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/70">
                <h3 className="text-sm font-semibold text-[#182B59]">Ubah Kata Sandi</h3>
                <p className="text-xs text-slate-500">
                  Masukkan kata sandi lama Anda untuk verifikasi keamanan. Jika lupa kata sandi, gunakan fitur pemulihan sandi dengan token di halaman login.
                </p>
              </div>

              <div className="p-5 sm:p-6 space-y-4">
                {pwdMsg && (
                  <div
                    role="alert"
                    className={`flex items-start gap-2 text-xs px-4 py-3 rounded-xl border ${
                      pwdMsg.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {pwdMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                    <span>{pwdMsg.text}</span>
                  </div>
                )}

                <div>
                  <label htmlFor="pwd-current" className="block text-xs font-semibold text-slate-700 mb-1">
                    Kata Sandi Saat Ini
                  </label>
                  <input
                    id="pwd-current"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="pwd-new" className="block text-xs font-semibold text-slate-700 mb-1">
                      Kata Sandi Baru (min. 8 karakter)
                    </label>
                    <input
                      id="pwd-new"
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="pwd-confirm" className="block text-xs font-semibold text-slate-700 mb-1">
                      Konfirmasi Kata Sandi Baru
                    </label>
                    <input
                      id="pwd-confirm"
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100"
                    />
                  </div>
                </div>
              </div>

              <div className="px-5 sm:px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end">
                <button
                  type="submit"
                  disabled={savingPwd}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#182B59] hover:bg-[#0B1633] rounded-xl transition-colors disabled:opacity-60 shadow-sm"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{savingPwd ? 'Memperbarui...' : 'Perbarui Kata Sandi'}</span>
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
