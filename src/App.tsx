/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { ApiError, apiRequest, getAuthToken, setAuthToken } from './lib/api';
import { auth, logOut as firebaseLogOut } from './lib/firebase';
import type { AuthUser } from './shared/types';
import { PublicPortal } from './components/PublicPortal';
import { AuthView } from './components/AuthView';
import { DashboardShell } from './components/DashboardShell';
import { ErrorBoundary } from './components/ErrorBoundary';

type AppSurface = 'public' | 'auth' | 'dashboard';

const SURFACE_STORAGE_KEY = 'sispka_active_surface';
const ACTIVE_TAB_STORAGE_KEY = 'sispka_active_tab';

function readStoredSurface(): AppSurface {
  try {
    const val = window.localStorage.getItem(SURFACE_STORAGE_KEY);
    if (val === 'dashboard' || val === 'public') return val;
  } catch {
    // ignore
  }
  return 'public';
}

function writeStoredSurface(next: AppSurface) {
  try {
    if (next === 'auth') {
      window.localStorage.removeItem(SURFACE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SURFACE_STORAGE_KEY, next);
    }
  } catch {
    // ignore
  }
}

function AppContent() {
  const [surface, setSurface] = useState<AppSurface>(() => {
    return getAuthToken() ? readStoredSurface() : 'public';
  });
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [restoringSession, setRestoringSession] = useState<boolean>(() => Boolean(getAuthToken()));

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, () => {
      // Keep Firebase Auth state initialized and synchronized
    });
    return unsubscribe;
  }, []);

  function navigateSurface(next: AppSurface) {
    setSurface(next);
    writeStoredSurface(next);
  }

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setRestoringSession(false);
      return;
    }

    let cancelled = false;
    apiRequest<{ user: AuthUser }>('/api/auth/me')
      .then((res) => {
        if (cancelled) return;
        setAuthUser(res.user);
        const preferred = readStoredSurface();
        const nextSurface: AppSurface = preferred === 'public' ? 'public' : 'dashboard';
        setSurface(nextSurface);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          setAuthToken(null);
          setAuthUser(null);
          navigateSurface('public');
          try {
            window.localStorage.removeItem(ACTIVE_TAB_STORAGE_KEY);
          } catch {
            // ignore
          }
        }
      })
      .finally(() => {
        if (!cancelled) setRestoringSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear local session regardless
    }
    try {
      await firebaseLogOut();
    } catch {
      // ignore if not signed in with Firebase
    }
    setAuthToken(null);
    setAuthUser(null);
    navigateSurface('public');
    try {
      window.localStorage.removeItem(ACTIVE_TAB_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <img
            src="/assets/aistudio/image_64a08bc7_b462fd0e.png"
            alt="Logo SISPKA"
            className="h-12 w-12 rounded-xl object-cover border border-slate-200 bg-white"
          />
          <p className="text-sm font-medium text-[#182B59]">Memulihkan sesi akun...</p>
        </div>
      </div>
    );
  }

  if (surface === 'auth') {
    return (
      <AuthView
        onSuccess={(user) => {
          setAuthUser(user);
          navigateSurface('dashboard');
        }}
        onBackPublic={() => navigateSurface('public')}
      />
    );
  }

  if (surface === 'dashboard' && authUser) {
    return (
      <DashboardShell
        user={authUser}
        onLogout={handleLogout}
        onOpenPublic={() => navigateSurface('public')}
        onUserUpdated={setAuthUser}
      />
    );
  }

  return (
    <PublicPortal
      authUser={authUser}
      onOpenLogin={() => navigateSurface('auth')}
      hasActiveSession={Boolean(authUser)}
      onReturnDashboard={() => {
        if (authUser) navigateSurface('dashboard');
        else navigateSurface('auth');
      }}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
