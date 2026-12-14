import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Calendar,
  FileCheck2,
  Landmark,
  ShieldCheck,
  Sparkles,
  Users,
  Vote,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatTanggal } from '../../lib/format';
import type { AuthUser } from '../../shared/types';
import type { DashboardTab } from '../DashboardShell';

interface SummaryResponse {
  activePeriod: {
    id: number;
    name: string;
    start_date: string;
    end_date: string;
    status: string;
    is_placeholder: number;
  } | null;
  metrics: {
    membersCount: number | null;
    pendingApprovalsCount: number | null;
    activeElectionsCount: number | null;
    openMeetingsCount: number | null;
    openActionItems: number;
    unreadNotifications: number;
    assignedSubmissionsCount: number | null;
  };
  roadmap: {
    koorbidDashboard?: { title: string; status: string; note: string };
    externalNotificationAdapters?: { title: string; status: string; note: string };
  } | null;
}

interface Props {
  user: AuthUser;
  onNavigateTab: (tab: DashboardTab) => void;
}

export function OverviewPanel({ user, onNavigateTab }: Props) {
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiRequest<SummaryResponse>('/api/internal/dashboard-summary');
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <div className="h-36 bg-slate-200/80 animate-pulse rounded-2xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 bg-slate-200/70 animate-pulse rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="border border-red-200 bg-red-50 p-5 rounded-2xl text-sm text-red-900">
        {error || 'Ringkasan dashboard tidak tersedia.'}
      </div>
    );
  }

  const rawCards: Array<{
    show: boolean;
    label: string;
    value: number | null;
    tab: DashboardTab;
    icon: React.ReactNode;
    accentBg: string;
    accentRing: string;
    hint: string;
  }> = [
    {
      show: data.metrics.membersCount !== null,
      label: 'Anggota Aktif',
      value: data.metrics.membersCount,
      tab: 'members',
      icon: <Users className="w-4 h-4 text-[#0284C7]" />,
      accentBg: 'bg-sky-50',
      accentRing: 'ring-sky-200/70',
      hint: 'Cakupan unit aktif',
    },
    {
      show: data.metrics.pendingApprovalsCount !== null,
      label: 'Menunggu Persetujuan',
      value: data.metrics.pendingApprovalsCount,
      tab: 'content',
      icon: <FileCheck2 className="w-4 h-4 text-[#D97706]" />,
      accentBg: 'bg-amber-50',
      accentRing: 'ring-amber-200/70',
      hint: 'Publikasi konten',
    },
    {
      show: data.metrics.activeElectionsCount !== null,
      label: 'E-Voting Aktif',
      value: data.metrics.activeElectionsCount,
      tab: 'voting',
      icon: <Vote className="w-4 h-4 text-[#1E3A8A]" />,
      accentBg: 'bg-blue-50',
      accentRing: 'ring-blue-200/70',
      hint: 'Pemilihan berjalan',
    },
    {
      show: data.metrics.assignedSubmissionsCount !== null,
      label: 'Aspirasi Terbuka',
      value: data.metrics.assignedSubmissionsCount,
      tab: 'submissions',
      icon: <ShieldCheck className="w-4 h-4 text-[#0284C7]" />,
      accentBg: 'bg-sky-50',
      accentRing: 'ring-sky-200/70',
      hint: 'Tiket ditindaklanjuti',
    },
    {
      show: data.metrics.openMeetingsCount !== null,
      label: 'Rapat Terjadwal',
      value: data.metrics.openMeetingsCount,
      tab: 'operations',
      icon: <Calendar className="w-4 h-4 text-[#1E3A8A]" />,
      accentBg: 'bg-blue-50',
      accentRing: 'ring-blue-200/70',
      hint: 'Agenda mendatang',
    },
    {
      show: true,
      label: 'Tindak Lanjut Terbuka',
      value: data.metrics.openActionItems,
      tab: 'operations',
      icon: <Landmark className="w-4 h-4 text-[#182B59]" />,
      accentBg: 'bg-slate-100',
      accentRing: 'ring-slate-200/80',
      hint: 'Hasil rapat & tugas',
    },
    {
      show: true,
      label: 'Notifikasi Baru',
      value: data.metrics.unreadNotifications,
      tab: 'audit',
      icon: <Bell className="w-4 h-4 text-[#D97706]" />,
      accentBg: 'bg-amber-50',
      accentRing: 'ring-amber-200/70',
      hint: 'Belum dibaca',
    },
  ];
  const cards = rawCards.filter((c) => c.show);
  const roleLabel =
    user.roles.map((r) => `${r.roleName}${r.unitName ? ` (${r.unitName})` : ''}`).join(' · ') ||
    'Belum ditetapkan';

  return (
    <div className="space-y-6">
      {/* Executive Greeting Hero Banner — Navy/Royal Blue with Subtle Sky & Gold accents */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#0B1633] via-[#182B59] to-[#1E3A8A] text-white p-5 sm:p-7 shadow-lg shadow-[#0B1633]/12 border border-white/10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_88%_20%,rgba(56,189,248,0.22),transparent_45%),radial-gradient(circle_at_12%_100%,rgba(217,119,6,0.16),transparent_40%)]"
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase text-[#FCD34D]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Panel Kerja SISPKA DPD 9 Jember</span>
            </div>
            <h2 className="font-serif text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Selamat datang, {user.memberName || user.username}
            </h2>
            <p className="text-xs sm:text-sm text-sky-100/90 leading-relaxed">
              {user.primaryUnitName || 'DPD 9 JEMBER'} · {roleLabel}
            </p>
          </div>

          <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-xl px-4 py-3.5 text-xs space-y-1 shrink-0 min-w-[230px]">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              Periode Kepengurusan Aktif
            </p>
            <p className="text-sm font-semibold text-white">
              {data.activePeriod ? data.activePeriod.name : 'Belum ada periode aktif'}
            </p>
            {data.activePeriod && (
              <p className="text-sky-100/80">
                {formatTanggal(data.activePeriod.start_date)} – {formatTanggal(data.activePeriod.end_date)}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Role-scoped Real Metrics Grid — 2 columns on mobile to keep page compact */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
        {cards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => onNavigateTab(card.tab)}
            className="group text-left bg-white/95 backdrop-blur-sm border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-xs hover:shadow-md hover:shadow-[#0B1633]/8 hover:border-[#0284C7]/45 transition-all flex flex-col justify-between gap-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-slate-700 leading-snug">
                  {card.label}
                </span>
                <span className="hidden sm:block text-[11px] text-slate-400 mt-0.5">
                  {card.hint}
                </span>
              </div>
              <div
                className={`p-2 rounded-xl ring-1 shrink-0 ${card.accentBg} ${card.accentRing}`}
              >
                {card.icon}
              </div>
            </div>
            <div className="flex items-end justify-between">
              <span className="font-mono text-2xl sm:text-3xl font-bold text-[#0B1633] tabular-nums leading-none">
                {card.value ?? 0}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0284C7] opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all">
                <span className="hidden sm:inline">Buka</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Quick Action Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Kelola Publikasi & Agenda', tab: 'content' as DashboardTab, desc: 'Berita DPD/DPC & foto kegiatan' },
          { label: 'Ringkasan Keuangan', tab: 'finance' as DashboardTab, desc: 'Pemasukan, pengeluaran & saldo' },
          { label: 'Surat & Rapat Internal', tab: 'operations' as DashboardTab, desc: 'Arsip surat & tindak lanjut' },
          { label: 'Kanal Aspirasi', tab: 'submissions' as DashboardTab, desc: 'Pantau & tindak lanjuti tiket' },
        ].map((item) => (
          <button
            key={item.tab}
            type="button"
            onClick={() => onNavigateTab(item.tab)}
            className="text-left bg-white border border-slate-200/90 hover:border-[#1E3A8A]/40 hover:bg-slate-50/70 rounded-xl px-4 py-3 transition-colors flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#182B59] truncate">{item.label}</p>
              <p className="text-[11px] text-slate-500 truncate">{item.desc}</p>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
          </button>
        ))}
      </div>

      {/* Roadmap & Pending Organization Decisions Notice */}
      {data.roadmap?.externalNotificationAdapters && (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3 shadow-xs">
          <h3 className="text-sm font-semibold text-[#182B59]">
            Status Roadmap &amp; Keputusan Organisasi
          </h3>
          <div className="grid grid-cols-1 gap-3 text-xs">
            <div className="bg-slate-50/90 border border-slate-200/80 rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-[#0F172A]">
                  {data.roadmap.externalNotificationAdapters.title}
                </p>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 shrink-0">
                  {data.roadmap.externalNotificationAdapters.status}
                </span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                {data.roadmap.externalNotificationAdapters.note}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
