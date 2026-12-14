import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, ShieldAlert } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { signInWithGoogle, syncFirebaseUserProfile } from '../lib/firebase';
import type { AuthUser } from '../shared/types';

interface Props {
  onSuccess: (user: AuthUser) => void;
  onBackPublic: () => void;
}

export function AuthView({ onSuccess, onBackPublic }: Props) {
  const [mode, setMode] = useState<'login' | 'claim' | 'reset'>('login');
  const [needsFirstRunSetup, setNeedsFirstRunSetup] = useState(false);
  const [passcodeRequired, setPasscodeRequired] = useState(false);
  const [checkingSetup, setCheckingSetup] = useState(true);

  // Login fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // First-run claim fields
  const [claimUsername, setClaimUsername] = useState('superadmin');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [showClaimPassword, setShowClaimPassword] = useState(false);
  const [claimPasscode, setClaimPasscode] = useState('');

  // Reset fields
  const [resetUsername, setResetUsername] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const res = await apiRequest<{ needsFirstRunSetup: boolean; passcodeRequired: boolean }>(
          '/api/auth/setup-status'
        );
        if (!cancelled) {
          setNeedsFirstRunSetup(res.needsFirstRunSetup);
          setPasscodeRequired(res.passcodeRequired);
          if (res.needsFirstRunSetup) {
            setMode('claim');
          }
        }
      } catch {
        // default to login mode
      } finally {
        if (!cancelled) setCheckingSetup(false);
      }
    }
    check();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke dashboard.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFirstRunClaim(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/first-run-claim', {
        method: 'POST',
        body: {
          username: claimUsername,
          email: claimEmail,
          password: claimPassword,
          bootstrapPasscode: claimPasscode || undefined,
        },
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengaktifkan akun awal.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResetSuccess(null);
    try {
      await apiRequest('/api/auth/reset-with-token', {
        method: 'POST',
        body: {
          username: resetUsername,
          resetToken,
          newPassword: resetPassword,
        },
      });
      setResetSuccess('Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru.');
      setMode('login');
      setUsername(resetUsername);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulihkan akses.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleLogin() {
    setBusy(true);
    setError(null);
    try {
      const cred = await signInWithGoogle();
      await syncFirebaseUserProfile(cred.user);
      const idToken = await cred.user.getIdToken();
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/firebase-login', {
        method: 'POST',
        body: { idToken },
      });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center px-4 py-12">
      <div className="max-w-md w-full mx-auto space-y-6">
        <button
          type="button"
          onClick={onBackPublic}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#182B59]"
        >
          <ArrowLeft className="w-4 h-4" />
          Kembali ke Portal Publik
        </button>

        <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="space-y-3 border-b border-slate-200 pb-4">
            <img
              src="/assets/aistudio/image_4ff3adce_0bf2809d.jpg"
              alt="Logo SISPKA - Sistem Informasi Serikat Pekerja Kereta Api"
              className="h-12 w-auto object-contain"
            />
            <div>
              <p className="text-xs uppercase tracking-widest text-[#0284C7] font-semibold">
                Dashboard Internal
              </p>
              <h1 className="font-serif text-2xl font-semibold text-[#0F172A]">SISPKA DPD 9 JEMBER</h1>
            </div>
          </div>

          {checkingSetup ? (
            <div className="h-32 bg-slate-100 animate-pulse rounded" />
          ) : mode === 'claim' && needsFirstRunSetup ? (
            <form onSubmit={handleFirstRunClaim} className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs text-slate-700 space-y-1">
                <p className="font-semibold text-[#0F172A]">Aktivasi Pengelola Sistem Awal (First-Run)</p>
                <p>
                  Belum ada akun terdaftar di basis data. Buat akun Superadmin pertama untuk mengelola peran, anggota, dan konfigurasi organisasi. Rute ini terkunci otomatis setelah diklaim.
                </p>
              </div>

              <div>
                <label htmlFor="claim-user" className="block text-sm font-medium mb-1">
                  Nama Pengguna Superadmin
                </label>
                <input
                  id="claim-user"
                  type="text"
                  required
                  minLength={3}
                  value={claimUsername}
                  onChange={(e) => setClaimUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                />
              </div>

              <div>
                <label htmlFor="claim-email" className="block text-sm font-medium mb-1">
                  Email Pengelola (Opsional)
                </label>
                <input
                  id="claim-email"
                  type="email"
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="pengelola@contoh.org"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                />
              </div>

              <div>
                <label htmlFor="claim-pass" className="block text-sm font-medium mb-1">
                  Kata Sandi Baru (Minimal 8 Karakter)
                </label>
                <div className="relative">
                  <input
                    id="claim-pass"
                    type={showClaimPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={claimPassword}
                    onChange={(e) => setClaimPassword(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                  />
                  <button
                    type="button"
                    aria-label={showClaimPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    onClick={() => setShowClaimPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 rounded"
                  >
                    {showClaimPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {passcodeRequired && (
                <div>
                  <label htmlFor="claim-passcode" className="block text-sm font-medium mb-1">
                    Kode Aktivasi Bootstrap (dari Environment)
                  </label>
                  <input
                    id="claim-passcode"
                    type="password"
                    required
                    value={claimPasscode}
                    onChange={(e) => setClaimPasscode(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                  />
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3" role="alert">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
              >
                {busy ? 'Mengaktifkan...' : 'Aktifkan Superadmin & Masuk'}
              </button>

              {!passcodeRequired && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleLogin}
                  className="w-full py-2.5 text-sm font-medium border border-slate-300 bg-white text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-60"
                >
                  Aktivasi & Masuk dengan Google
                </button>
              )}
            </form>
          ) : mode === 'reset' ? (
            <form onSubmit={handleReset} className="space-y-4">
              <div className="space-y-1">
                <h2 className="font-semibold text-base flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#182B59]" />
                  Pemulihan Akses Akun
                </h2>
                <p className="text-xs text-slate-600">
                  Masukkan token pemulihan satu kali pakai yang diterbitkan oleh pengelola sistem.
                </p>
              </div>

              <div>
                <label htmlFor="reset-user" className="block text-sm font-medium mb-1">
                  Nama Pengguna
                </label>
                <input
                  id="reset-user"
                  type="text"
                  required
                  value={resetUsername}
                  onChange={(e) => setResetUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                />
              </div>

              <div>
                <label htmlFor="reset-token" className="block text-sm font-medium mb-1">
                  Token Pemulihan
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                />
              </div>

              <div>
                <label htmlFor="reset-pass" className="block text-sm font-medium mb-1">
                  Kata Sandi Baru (Minimal 8 Karakter)
                </label>
                <div className="relative">
                  <input
                    id="reset-pass"
                    type={showResetPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={resetPassword}
                    onChange={(e) => setResetPassword(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                  />
                  <button
                    type="button"
                    aria-label={showResetPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    onClick={() => setShowResetPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 rounded"
                  >
                    {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3" role="alert">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
              >
                {busy ? 'Memproses...' : 'Simpan Kata Sandi Baru'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('login');
                }}
                className="w-full text-xs text-slate-600 hover:underline"
              >
                Kembali ke form masuk
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              {resetSuccess && (
                <p className="text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded p-3">
                  {resetSuccess}
                </p>
              )}

              <div>
                <label htmlFor="login-user" className="block text-sm font-medium mb-1">
                  Nama Pengguna atau Email
                </label>
                <input
                  id="login-user"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                />
              </div>

              <div>
                <label htmlFor="login-pass" className="block text-sm font-medium mb-1">
                  Kata Sandi
                </label>
                <div className="relative">
                  <input
                    id="login-pass"
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#182B59]"
                  />
                  <button
                    type="button"
                    aria-label={showLoginPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    onClick={() => setShowLoginPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 rounded"
                  >
                    {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3" role="alert">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium bg-[#182B59] text-white rounded-md hover:bg-[#112044] disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                {busy ? 'Memverifikasi...' : 'Masuk ke Dashboard'}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleLogin}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium border border-slate-300 bg-white text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-60"
              >
                Masuk dengan Google
              </button>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('reset');
                  }}
                  className="text-[#0284C7] hover:underline font-medium"
                >
                  Punya token pemulihan akses?
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
