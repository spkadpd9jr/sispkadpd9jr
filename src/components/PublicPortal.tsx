import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Landmark,
  MapPin,
  Menu,
  Pencil,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatRupiah, formatTanggal } from '../lib/format';
import type { BoardStructureItem } from '../shared/orgHierarchy';
import { PublicAspirationSection } from './PublicAspirationSection';
import { BoardHierarchyTree } from './public/BoardHierarchyTree';
import {
  DEFAULT_EDITORIAL_GALLERY,
  DPC_SHOWCASE_LIST,
  PUBLIC_MEDIA,
  resolveDpcImage,
  type EditorialGalleryItem,
} from './public/mediaAssets';
import {
  BackToTopButton,
  CountUpNumber,
  EASE_PREMIUM,
  ScrollProgressBar,
  ScrollReveal,
  StaggerGrid,
  StaggerItem,
} from './public/MotionPrimitives';
import { PublicFinanceChart } from './public/PublicFinanceChart';
import { PublicFooter } from './public/PublicFooter';
import { PublicLightbox } from './public/PublicLightbox';
import { DpcCardEditorModal, HeroEditorModal } from './public/PortalVisualEditors';
import { MAX_GALLERY_VISIBLE, type PortalVisualConfig } from '../shared/portalVisual';
import type { AuthUser } from '../shared/types';

export type PublicTab = 'beranda' | 'publikasi' | 'struktur' | 'keuangan' | 'aspirasi';

interface PublicBootstrap {
  organization: {
    officialName: string;
    addressPlaceholder?: string;
    contactPlaceholder?: string;
    logoStatus?: string;
  };
  privacyPolicy?: {
    publicMemberDefault?: string;
    anonymityBoundaryNote?: string;
    status?: string;
  };
  activePeriod: {
    id: number;
    name: string;
    start_date: string;
    end_date: string;
    status: string;
    notes: string | null;
    is_placeholder: number;
  } | null;
  units: Array<{
    id: number;
    code: string;
    name: string;
    unit_type: 'DPD' | 'DPC';
    status: string;
    is_dummy: number;
    address_placeholder: string | null;
    contact_placeholder: string | null;
    description: string | null;
  }>;
  publicStructure: BoardStructureItem[];
  portalVisual?: PortalVisualConfig;
  stats?: {
    dpcCount: number;
    memberCount: number;
    activityCount: number;
    publicationCount: number;
  };
}

interface PublicContentSummary {
  id: number;
  content_type: 'berita' | 'publikasi' | 'kegiatan';
  title: string;
  slug: string;
  summary: string;
  category: string;
  published_at: string | null;
  event_start_at: string | null;
  event_location: string | null;
  photo_url?: string | null;
  is_dummy: number;
  unit_id: number;
  unit_name: string;
  unit_type: string;
}

interface PublicContentDetail extends PublicContentSummary {
  body: string;
  event_end_at: string | null;
  period_name: string | null;
}

interface PublicFinanceResponse {
  summary: {
    totalIncome: number;
    totalExpense: number;
    balance: number;
    transactionCount: number;
  };
  byCategory: Array<{
    categoryName: string;
    txType: string;
    total: number;
    isDummy: boolean;
  }>;
  hasDummyData: boolean;
  notice: string;
}

interface Props {
  authUser?: AuthUser | null;
  onOpenLogin: () => void;
  hasActiveSession: boolean;
  onReturnDashboard: () => void;
}

function CorporatePageBanner({
  kicker,
  title,
  description,
  children,
}: {
  kicker: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="relative overflow-hidden bg-[#0B1633] text-white">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(2,132,199,0.24),transparent_55%),radial-gradient(circle_at_bottom_left,rgba(217,119,6,0.12),transparent_50%)]"
      />
      <div className="relative w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-12 sm:py-16">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-3xl">
            <p className="text-xs font-semibold tracking-wider text-sky-300">
              {kicker}
            </p>
            <h1 className="font-serif text-3xl sm:text-4xl lg:text-[2.6rem] font-semibold leading-tight text-white">
              {title}
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              {description}
            </p>
          </div>
          {children && <div className="shrink-0">{children}</div>}
        </div>
      </div>
      <div className="h-1 w-full bg-gradient-to-r from-[#182B59] via-[#0284C7] to-[#D97706]" />
    </section>
  );
}

export function PublicPortal({ authUser, onOpenLogin, hasActiveSession, onReturnDashboard }: Props) {
  const isSuperadmin = Boolean(authUser?.roles?.some((r) => r.roleCode === 'superadmin'));
  const [tab, setTab] = useState<PublicTab>('beranda');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [portalVisual, setPortalVisual] = useState<PortalVisualConfig>({ hero: {}, dpcOverrides: {}, gallery: [] });
  const [heroEditorOpen, setHeroEditorOpen] = useState(false);
  const [editingDpcCard, setEditingDpcCard] = useState<{
    key: string;
    name: string;
    regionLabel: string;
    image: string;
  } | null>(null);
  const [allContents, setAllContents] = useState<PublicContentSummary[]>([]);
  const [contents, setContents] = useState<PublicContentSummary[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<PublicContentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [contentTypeFilter, setContentTypeFilter] = useState<string>('');
  const [contentUnitFilter, setContentUnitFilter] = useState<string>('');
  const [contentSearch, setContentSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Struktur DPC focus
  const [selectedDpcKey, setSelectedDpcKey] = useState<string | null>(null);
  const dpcSectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Lightbox
  const [lightboxItem, setLightboxItem] = useState<EditorialGalleryItem | null>(null);

  // Finance (used on Beranda preview + Keuangan tab)
  const [finUnitId, setFinUnitId] = useState<string>('');
  const [finMonth, setFinMonth] = useState<string>('');
  const [finYear, setFinYear] = useState<string>('2026');
  const [financeData, setFinanceData] = useState<PublicFinanceResponse | null>(null);
  const [financeLoading, setFinanceLoading] = useState(false);

  // Hero subtle parallax (window scrollY avoids unhydrated ref errors during loading/tab changes)
  const reduceMotion = useReducedMotion();
  const { scrollY } = useScroll();
  const heroBgY = useTransform(scrollY, [0, 800], ['0%', '12%']);
  const heroCardY = useTransform(scrollY, [0, 800], ['0px', '-24px']);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadInitial() {
      setLoading(true);
      setError(null);
      try {
        const [bootRes, contentRes, finRes] = await Promise.all([
          apiRequest<PublicBootstrap>('/api/public/bootstrap'),
          apiRequest<{ items: PublicContentSummary[]; total: number }>('/api/public/contents?limit=30'),
          apiRequest<PublicFinanceResponse>('/api/public/finance-summary?year=2026').catch(() => null),
        ]);
        if (!cancelled) {
          setBootstrap(bootRes);
          setPortalVisual(bootRes.portalVisual || { hero: {}, dpcOverrides: {}, gallery: [] });
          setAllContents(contentRes.items);
          setContents(contentRes.items);
          if (finRes) setFinanceData(finRes);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal memuat portal publik.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (tab !== 'publikasi') return;
    let cancelled = false;
    async function loadFilteredContents() {
      const qs = new URLSearchParams();
      if (contentTypeFilter) qs.set('type', contentTypeFilter);
      if (contentUnitFilter) qs.set('unitId', contentUnitFilter);
      if (contentSearch.trim()) qs.set('q', contentSearch.trim());
      try {
        const res = await apiRequest<{ items: PublicContentSummary[] }>(
          `/api/public/contents?${qs.toString()}`
        );
        if (!cancelled) setContents(res.items);
      } catch {
        // silent live filter error
      }
    }
    loadFilteredContents();
    return () => {
      cancelled = true;
    };
  }, [tab, contentTypeFilter, contentUnitFilter, contentSearch]);

  useEffect(() => {
    if (!selectedSlug) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    async function loadDetail() {
      setDetailError(null);
      try {
        const res = await apiRequest<{ item: PublicContentDetail }>(
          `/api/public/contents/${encodeURIComponent(selectedSlug!)}`
        );
        if (!cancelled) setDetail(res.item);
      } catch (err) {
        if (!cancelled) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : 'Konten tidak ditemukan.');
        }
      }
    }
    loadDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedSlug]);

  useEffect(() => {
    if (tab !== 'keuangan') return;
    let cancelled = false;
    async function loadFinance() {
      setFinanceLoading(true);
      const qs = new URLSearchParams();
      if (finUnitId) qs.set('unitId', finUnitId);
      if (finMonth) qs.set('month', finMonth);
      if (finYear) qs.set('year', finYear);
      try {
        const res = await apiRequest<PublicFinanceResponse>(
          `/api/public/finance-summary?${qs.toString()}`
        );
        if (!cancelled) setFinanceData(res);
      } catch {
        // ignore
      } finally {
        if (!cancelled) setFinanceLoading(false);
      }
    }
    loadFinance();
    return () => {
      cancelled = true;
    };
  }, [tab, finUnitId, finMonth, finYear]);

  function navigateTab(next: PublicTab) {
    setSelectedSlug(null);
    setTab(next);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openArticle(slug: string) {
    setTab('publikasi');
    setSelectedSlug(slug);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openDpcInStructure(dpcName: string) {
    const key = dpcName.toLowerCase();
    setSelectedDpcKey(key);
    setSelectedSlug(null);
    setTab('struktur');
    setMobileMenuOpen(false);
    window.setTimeout(() => {
      const matchKey = Object.keys(dpcSectionRefs.current).find((k) =>
        k.toLowerCase().includes(key.replace('dpc ', ''))
      );
      if (matchKey && dpcSectionRefs.current[matchKey]) {
        dpcSectionRefs.current[matchKey]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 280);
  }

  const navItems: Array<{ id: PublicTab; label: string }> = [
    { id: 'beranda', label: 'Beranda' },
    { id: 'publikasi', label: 'Publikasi' },
    { id: 'struktur', label: 'Struktur Organisasi' },
    { id: 'keuangan', label: 'Keuangan' },
    { id: 'aspirasi', label: 'Aspirasi' },
  ];

  const leadItem = allContents[0] || null;
  const secondaryItems = allContents.slice(1, 5);
  const upcomingEvents = useMemo(
    () => allContents.filter((c) => c.content_type === 'kegiatan'),
    [allContents]
  );

  const dpdStructure = bootstrap?.publicStructure.filter((item) => item.unitType === 'DPD') || [];
  const dpcUnits = bootstrap?.units.filter((u) => u.unit_type === 'DPC') || [];
  const dpcStructureByUnit = dpcUnits.map((unit) => ({
    unit,
    items: (bootstrap?.publicStructure || []).filter(
      (item) => item.unitType === 'DPC' && item.unitId === unit.id
    ),
  }));

  // Combine latest uploaded photos (Hero/DPC) + published photos + editorial fallback (max 7 latest)
  const uploadedGalleryIds = useMemo(
    () => new Set((portalVisual.gallery || []).map((g) => g.id)),
    [portalVisual.gallery]
  );

  const galleryItems: EditorialGalleryItem[] = useMemo(() => {
    const uploaded: EditorialGalleryItem[] = (portalVisual.gallery || []).map((g) => ({
      id: g.id,
      src: g.src,
      title: g.title,
      caption: g.caption,
      category: g.category,
      dateLabel: formatTanggal(g.uploadedAt),
      location: g.location,
    }));
    const contentPhotos: EditorialGalleryItem[] = allContents
      .filter((c) => Boolean(c.photo_url))
      .slice(0, MAX_GALLERY_VISIBLE)
      .map((c) => ({
        id: `pub-${c.id}`,
        src: c.photo_url!,
        title: c.title,
        caption: c.summary,
        category: c.unit_name,
        dateLabel: formatTanggal(c.published_at || c.event_start_at),
        location: c.event_location || undefined,
      }));
    return [...uploaded, ...contentPhotos, ...DEFAULT_EDITORIAL_GALLERY].slice(0, MAX_GALLERY_VISIBLE);
  }, [portalVisual.gallery, allContents]);

  async function handleDeleteGalleryItem(id: string) {
    try {
      const res = await apiRequest<{ portalVisual: PortalVisualConfig }>(
        `/api/internal/portal-visual/gallery/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      setPortalVisual(res.portalVisual);
    } catch {
      // ignore silent failure
    }
  }

  // Real DPC cards merged with the 8 requested DPCs + superadmin overrides (balanced 4x2 grid)
  const dpcCards = useMemo(() => {
    const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    return DPC_SHOWCASE_LIST.map((showcase, idx) => {
      const matchedUnit = dpcUnits.find((u) => {
        const nu = normalize(u.name);
        const nk = normalize(showcase.key);
        return nu.includes(nk);
      });
      const override = portalVisual.dpcOverrides?.[showcase.key];
      return {
        key: showcase.key,
        id: matchedUnit?.id ?? -(idx + 1),
        code: matchedUnit?.code ?? '',
        name: override?.name || matchedUnit?.name || showcase.name,
        regionLabel: override?.regionLabel || showcase.regionLabel,
        image: override?.imageUrl || showcase.image,
        imageAlt: showcase.imageAlt,
        memberBoardCount: matchedUnit
          ? (bootstrap?.publicStructure || []).filter(
              (s) => s.unitType === 'DPC' && s.unitId === matchedUnit.id
            ).length
          : 0,
      };
    });
  }, [dpcUnits, bootstrap?.publicStructure, portalVisual.dpcOverrides]);

  const resolvedHero = useMemo(
    () => ({
      kicker:
        portalVisual.hero?.kicker ||
        'Portal Resmi Organisasi · Wilayah Kerja Daerah Operasi 9 Jember',
      headline:
        portalVisual.hero?.headline ||
        'Sistem Informasi dan Administrasi Organisasi SPKA DPD 9 Jember.',
      subheadline:
        portalVisual.hero?.subheadline ||
        'Akses publikasi resmi, agenda kegiatan, struktur kepengurusan DPD dan DPC, ringkasan laporan keuangan, serta kanal aspirasi pekerja secara aman.',
      sideTitle:
        portalVisual.hero?.sideTitle ||
        bootstrap?.activePeriod?.name ||
        'Periode Kepengurusan Aktif',
      sideCaption:
        portalVisual.hero?.sideCaption ||
        'Menjaga transparansi, solidaritas anggota, dan tata kelola administrasi di lingkungan SPKA DPD 9 Jember.',
      bgImageUrl: portalVisual.hero?.bgImageUrl || PUBLIC_MEDIA.heroRailway,
      sideImageUrl: portalVisual.hero?.sideImageUrl || PUBLIC_MEDIA.heroWorkers,
    }),
    [portalVisual.hero, bootstrap?.activePeriod?.name]
  );

  const isOverlayHeader = tab === 'beranda' && !scrolled && !mobileMenuOpen;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <ScrollProgressBar />

      {/* ============================================= */}
      {/* STICKY CORPORATE GLASS HEADER                 */}
      {/* ============================================= */}
      <header
        className={`fixed top-0 inset-x-0 z-40 transition-all duration-300 ${
          isOverlayHeader
            ? 'bg-[#0B1633]/40 backdrop-blur-md border-b border-white/10'
            : 'bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-sm shadow-[#0B1633]/5'
        }`}
      >
        <div className="w-full px-3 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 h-16 sm:h-[72px] flex items-center justify-between gap-2 sm:gap-4 lg:gap-8">
          {/* Brand Zone — Horizontal Transparent SISPKA Logo */}
          <button
            type="button"
            onClick={() => navigateTab('beranda')}
            aria-label="Beranda SISPKA DPD 9 JEMBER"
            className="flex items-center shrink-0 text-left focus-visible:outline-2 focus-visible:outline-[#0284C7] rounded-lg py-1"
          >
            <img
              src={
                isOverlayHeader
                  ? '/assets/brand/sispka-logo-horizontal-dark.png'
                  : '/assets/brand/sispka-logo-horizontal-light.png'
              }
              alt="SISPKA"
              className="h-9 sm:h-11 lg:h-12 w-auto object-contain select-none"
            />
          </button>

          {/* Primary Nav */}
          <nav
            className="hidden lg:flex items-center gap-6 xl:gap-8"
            aria-label="Navigasi Portal Publik"
          >
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-[#0284C7] ${
                    isOverlayHeader
                      ? active
                        ? 'text-white font-semibold'
                        : 'text-slate-200 hover:text-white'
                      : active
                        ? 'text-[#182B59] font-semibold'
                        : 'text-slate-600 hover:text-[#182B59]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="public-nav-indicator"
                      transition={{ duration: 0.28, ease: EASE_PREMIUM }}
                      className={`absolute left-0 right-0 bottom-0 h-[2px] rounded-full ${
                        isOverlayHeader ? 'bg-[#F59E0B]' : 'bg-[#0284C7]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Primary Action */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={hasActiveSession ? onReturnDashboard : onOpenLogin}
              className={`inline-flex items-center gap-1.5 px-3 sm:px-5 py-1.5 sm:py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 shadow-xs ${
                isOverlayHeader
                  ? 'bg-[#D97706] text-white hover:bg-[#B45309]'
                  : 'bg-[#182B59] text-white hover:bg-[#0B1633]'
              }`}
            >
              <span>Dashboard</span>
              <ArrowRight className="w-3.5 h-3.5 hidden sm:inline" />
            </button>
            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className={`lg:hidden shrink-0 inline-flex items-center justify-center p-2 rounded-lg transition-colors border ${
                isOverlayHeader
                  ? 'text-white bg-white/10 border-white/20 hover:bg-white/20'
                  : 'text-[#182B59] bg-slate-100 border-slate-200 hover:bg-slate-200'
              }`}
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Animated Mobile Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.nav
              aria-label="Navigasi Mobile"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: EASE_PREMIUM }}
              className="lg:hidden border-t border-slate-200 bg-white px-4 py-4 shadow-lg flex flex-col gap-1"
            >
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`text-left px-4 py-3 text-sm font-medium rounded-lg transition-colors ${
                    tab === item.id
                      ? 'bg-[#182B59] text-white font-semibold'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      {/* Main Content */}
      <main className={`flex-1 ${tab === 'beranda' ? '' : 'pt-16 sm:pt-[72px]'}`}>
        {loading ? (
          <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 pt-28 pb-16 space-y-6" aria-busy="true">
            <div className="h-10 w-2/3 bg-slate-200 animate-pulse rounded-lg" />
            <div className="h-[380px] w-full bg-slate-200 animate-pulse rounded-2xl" />
          </div>
        ) : error ? (
          <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 pt-28 pb-16">
            <div className="border border-red-200 bg-red-50 p-6 rounded-xl text-red-900">
              <h2 className="font-serif text-xl font-semibold mb-2">Gagal Memuat Portal</h2>
              <p className="text-sm">{error}</p>
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${tab}-${selectedSlug || 'list'}`}
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.28, ease: EASE_PREMIUM }}
            >
              {/* ================================================= */}
              {/* TAB: BERANDA (PREMIUM CORPORATE LANDING PAGE)     */}
              {/* ================================================= */}
              {tab === 'beranda' && (
                <div>
                  {/* 1. HERO SECTION */}
                  <section
                    className="relative min-h-[88vh] lg:min-h-[92vh] flex items-center overflow-hidden bg-[#0B1633] text-white pt-24 pb-28 lg:pt-28 lg:pb-32"
                  >
                    {/* Background photo with subtle parallax & Ken Burns */}
                    <motion.div
                      style={reduceMotion ? undefined : { y: heroBgY }}
                      className="absolute inset-0 scale-105"
                      aria-hidden="true"
                    >
                      <img
                        src={resolvedHero.bgImageUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover animate-hero-kenburns"
                      />
                    </motion.div>

                    {/* Corporate Gradient Scrim */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-r from-[#0B1633]/92 via-[#0B1633]/78 to-[#0B1633]/42"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-[#0B1633] via-transparent to-[#0B1633]/50"
                    />
                    {/* Subtle geometric gold & sky accent arcs */}
                    <div
                      aria-hidden="true"
                      className="hidden lg:block absolute -right-24 top-1/4 w-[520px] h-[520px] rounded-full border border-sky-400/15 pointer-events-none"
                    />

                    <div className="relative z-10 w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20">
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
                        {/* Left Editorial Copy */}
                        <div className="lg:col-span-7 space-y-6">
                          <motion.p
                            initial={reduceMotion ? false : { opacity: 0, y: 14 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.5, ease: EASE_PREMIUM }}
                            className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold tracking-wider text-sky-300"
                          >
                            <span className="h-[2px] w-6 bg-[#F59E0B]" aria-hidden="true" />
                            <span>{resolvedHero.kicker}</span>
                          </motion.p>

                          <motion.h1
                            initial={reduceMotion ? false : { opacity: 0, y: 18 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.6, delay: 0.08, ease: EASE_PREMIUM }}
                            className="font-serif text-[clamp(2.15rem,4.4vw,3.85rem)] leading-[1.12] font-semibold tracking-tight text-white max-w-3xl"
                          >
                            {resolvedHero.headline}
                          </motion.h1>

                          <motion.p
                            initial={reduceMotion ? false : { opacity: 0, y: 18 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.6, delay: 0.16, ease: EASE_PREMIUM }}
                            className="text-base sm:text-lg text-slate-200 leading-relaxed max-w-2xl"
                          >
                            {resolvedHero.subheadline}
                          </motion.p>

                          <motion.div
                            initial={reduceMotion ? false : { opacity: 0, y: 18 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.6, delay: 0.24, ease: EASE_PREMIUM }}
                            className="flex flex-wrap items-center gap-4 pt-2"
                          >
                            <button
                              type="button"
                              onClick={() => navigateTab('publikasi')}
                              className="group inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold bg-[#0284C7] text-white rounded-lg hover:bg-[#0369A1] transition-all shadow-lg shadow-[#0284C7]/25 whitespace-nowrap"
                            >
                              <span>Jelajahi Publikasi</span>
                              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                            </button>
                            <button
                              type="button"
                              onClick={() => navigateTab('aspirasi')}
                              className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-semibold bg-white/10 backdrop-blur-sm border border-white/25 text-white rounded-lg hover:bg-white/20 transition-all whitespace-nowrap"
                            >
                              <ShieldCheck className="w-4 h-4 text-[#F59E0B]" />
                              <span>Sampaikan Aspirasi</span>
                            </button>
                          </motion.div>
                        </div>

                        {/* Right Asymmetric Visual Showcase */}
                        <motion.div
                          style={reduceMotion ? undefined : { y: heroCardY }}
                          initial={reduceMotion ? false : { opacity: 0, scale: 0.96, y: 24 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          transition={{ duration: 0.75, delay: 0.2, ease: EASE_PREMIUM }}
                          className="lg:col-span-5 hidden sm:block"
                        >
                          <div className="relative rounded-2xl overflow-hidden border border-white/15 shadow-2xl shadow-black/40 bg-[#0F1E42]">
                            {isSuperadmin && (
                              <button
                                type="button"
                                onClick={() => setHeroEditorOpen(true)}
                                aria-label="Edit Hero Beranda"
                                className="absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0B1633]/80 hover:bg-[#0B1633] text-white border border-white/25 backdrop-blur-sm transition-colors shadow-md"
                              >
                                <Pencil className="w-3.5 h-3.5 text-amber-300" />
                                <span>Edit</span>
                              </button>
                            )}
                            <div className="aspect-[4/3] overflow-hidden">
                              <img
                                src={resolvedHero.sideImageUrl}
                                alt="Profesional pekerja kereta api di lingkungan kerja stasiun"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="p-5 bg-gradient-to-t from-[#0B1633] via-[#0B1633]/95 to-[#0B1633]/85 text-white space-y-1">
                              <p className="text-xs font-medium text-sky-300">
                                {resolvedHero.sideTitle}
                              </p>
                              <p className="text-sm font-medium text-slate-100 leading-snug">
                                {resolvedHero.sideCaption}
                              </p>
                            </div>
                          </div>
                        </motion.div>
                      </div>
                    </div>

                    {isSuperadmin && (
                      <button
                        type="button"
                        onClick={() => setHeroEditorOpen(true)}
                        aria-label="Edit Hero Beranda (Mobile)"
                        className="sm:hidden absolute top-20 right-4 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0B1633]/80 text-white border border-white/25 backdrop-blur-sm shadow-md"
                      >
                        <Pencil className="w-3.5 h-3.5 text-amber-300" />
                        <span>Edit</span>
                      </button>
                    )}

                    {/* Scroll indicator */}
                    <div className="absolute bottom-16 sm:bottom-[4.5rem] left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-1 text-xs text-slate-300/90 pointer-events-none">
                      <span className="hidden sm:inline">Gulir ke bawah</span>
                      <ChevronDown className="w-4 h-4 animate-bounce text-sky-300" />
                    </div>
                  </section>

                  {/* 2. ORGANIZATION HIGHLIGHT & LIVE DB STATS */}
                  <section className="relative z-20 w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 -mt-10 sm:-mt-12">
                    <ScrollReveal>
                      <div className="bg-white rounded-2xl shadow-xl shadow-[#0B1633]/8 border border-slate-200/80 overflow-hidden">
                        {/* Stats Row */}
                        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x-0 lg:divide-x divide-slate-200">
                          <div className="p-5 sm:p-6 lg:p-7 space-y-1 border-r border-slate-200 lg:border-r-0">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                              <span>Cabang DPC</span>
                              <Building2 className="w-4 h-4 text-[#0284C7]" />
                            </div>
                            <p className="font-serif text-3xl font-semibold text-[#182B59]">
                              <CountUpNumber value={bootstrap?.stats?.dpcCount ?? dpcUnits.length} />
                            </p>
                            <p className="text-xs text-slate-500">Unit DPC terdaftar</p>
                          </div>

                          <div className="p-5 sm:p-6 lg:p-7 space-y-1">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                              <span>Anggota Aktif</span>
                              <Users className="w-4 h-4 text-[#182B59]" />
                            </div>
                            <p className="font-serif text-3xl font-semibold text-[#182B59]">
                              <CountUpNumber value={bootstrap?.stats?.memberCount ?? 0} />
                            </p>
                            <p className="text-xs text-slate-500">Data keanggotaan sistem</p>
                          </div>

                          <div className="p-5 sm:p-6 lg:p-7 space-y-1 border-r border-slate-200 lg:border-r-0">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                              <span>Publikasi Resmi</span>
                              <FileText className="w-4 h-4 text-[#0284C7]" />
                            </div>
                            <p className="font-serif text-3xl font-semibold text-[#182B59]">
                              <CountUpNumber value={bootstrap?.stats?.publicationCount ?? allContents.length} />
                            </p>
                            <p className="text-xs text-slate-500">Artikel &amp; berita terbit</p>
                          </div>

                          <div className="p-5 sm:p-6 lg:p-7 space-y-1">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                              <span>Agenda Kegiatan</span>
                              <Calendar className="w-4 h-4 text-[#D97706]" />
                            </div>
                            <p className="font-serif text-3xl font-semibold text-[#182B59]">
                              <CountUpNumber value={bootstrap?.stats?.activityCount ?? upcomingEvents.length} />
                            </p>
                            <p className="text-xs text-slate-500">Kegiatan publik tercatat</p>
                          </div>
                        </div>

                        {/* Horizontal Period & Secretariat Bar */}
                        <div className="bg-slate-50 border-t border-slate-200 px-5 sm:px-7 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                          <div className="space-y-1 text-sm">
                            <p className="font-semibold text-[#0F172A]">
                              {bootstrap?.activePeriod
                                ? `${bootstrap.activePeriod.name} · Periode Aktif`
                                : 'Periode kepengurusan belum ditetapkan'}
                            </p>
                            <p className="text-xs text-slate-600">
                              {bootstrap?.activePeriod
                                ? `Masa bakti: ${formatTanggal(bootstrap.activePeriod.start_date)} – ${formatTanggal(bootstrap.activePeriod.end_date)}`
                                : 'Jadwal masa bakti mengikuti ketetapan resmi pengurus.'}
                              {bootstrap?.organization?.addressPlaceholder
                                ? ` · ${bootstrap.organization.addressPlaceholder}`
                                : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-4 shrink-0">
                            <button
                              type="button"
                              onClick={() => navigateTab('struktur')}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#182B59] hover:text-[#0284C7] transition-colors whitespace-nowrap"
                            >
                              <span>Struktur Organisasi</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const el = document.getElementById('jelajahi-dpc');
                                el?.scrollIntoView({ behavior: 'smooth' });
                              }}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:text-[#182B59] transition-colors whitespace-nowrap"
                            >
                              <span>Jelajahi DPC</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </ScrollReveal>
                  </section>

                  {/* 3. PUBLIKASI & BERITA TERBARU */}
                  <section className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-16 sm:py-20 space-y-8">
                    <ScrollReveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold tracking-wider text-[#0284C7]">
                          Informasi Terkini
                        </p>
                        <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A]">
                          Publikasi &amp; Berita Terbaru
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTab('publikasi')}
                        className="group inline-flex items-center gap-1.5 text-sm font-semibold text-[#182B59] hover:text-[#0284C7] transition-colors whitespace-nowrap"
                      >
                        <span>Lihat semua publikasi</span>
                        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                      </button>
                    </ScrollReveal>

                    {allContents.length === 0 ? (
                      <div className="border border-slate-200 bg-white rounded-2xl p-10 text-center space-y-2">
                        <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                        <p className="font-serif text-xl font-semibold text-[#0F172A]">
                          Belum ada publikasi yang diterbitkan
                        </p>
                        <p className="text-sm text-slate-600 max-w-md mx-auto">
                          Berita DPD, berita DPC, pengumuman, dan dokumentasi program kerja yang telah disetujui akan otomatis tampil di sini.
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                        {/* Featured Lead News */}
                        {leadItem && (
                          <ScrollReveal className="lg:col-span-7">
                            <article
                              className="group h-full bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-xs hover:shadow-lg transition-all duration-300 flex flex-col"
                            >
                              <div className="relative aspect-[16/9] overflow-hidden bg-slate-100">
                                <img
                                  src={leadItem.photo_url || PUBLIC_MEDIA.governanceForum}
                                  alt={leadItem.title}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                />
                                <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                              </div>
                              <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between space-y-5">
                                <div className="space-y-3">
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                    <span className="font-semibold text-[#D97706] capitalize">
                                      {leadItem.content_type}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-medium text-[#182B59]">
                                      {leadItem.unit_name}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{formatTanggal(leadItem.published_at || leadItem.event_start_at)}</span>
                                    {leadItem.is_dummy === 1 && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-[#D97706]">Contoh Demonstrasi</span>
                                      </>
                                    )}
                                  </div>
                                  <h3 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0F172A] leading-snug group-hover:text-[#182B59] transition-colors">
                                    <button
                                      type="button"
                                      onClick={() => openArticle(leadItem.slug)}
                                      className="text-left"
                                    >
                                      {leadItem.title}
                                    </button>
                                  </h3>
                                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed line-clamp-3">
                                    {leadItem.summary}
                                  </p>
                                </div>
                                <div>
                                  <button
                                    type="button"
                                    onClick={() => openArticle(leadItem.slug)}
                                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0284C7] hover:text-[#182B59] transition-colors"
                                  >
                                    <span>Baca selengkapnya</span>
                                    <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                                  </button>
                                </div>
                              </div>
                            </article>
                          </ScrollReveal>
                        )}

                        {/* Asymmetric Secondary List */}
                        <div className="lg:col-span-5 flex flex-col gap-4">
                          {secondaryItems.length === 0 ? (
                            <div className="h-full border border-slate-200 bg-white rounded-2xl p-8 flex items-center justify-center text-center text-sm text-slate-500">
                              Publikasi tambahan dari DPD maupun DPC akan muncul di bagian ini.
                            </div>
                          ) : (
                            secondaryItems.map((item, idx) => (
                              <ScrollReveal key={item.id} delay={idx * 0.05}>
                                <article className="group bg-white border border-slate-200/80 rounded-xl p-4 sm:p-5 hover:shadow-md hover:border-[#0284C7]/40 transition-all duration-300 flex gap-4 items-start">
                                  <div className="w-24 sm:w-28 h-20 rounded-lg overflow-hidden shrink-0 bg-slate-100">
                                    <img
                                      src={item.photo_url || PUBLIC_MEDIA.teamBriefing}
                                      alt={item.title}
                                      referrerPolicy="no-referrer"
                                      loading="lazy"
                                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                                      <span className="font-semibold text-[#D97706] capitalize">
                                        {item.content_type}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-[#182B59] font-medium truncate">
                                        {item.unit_name}
                                      </span>
                                    </div>
                                    <h3 className="font-serif text-base font-semibold text-[#0F172A] leading-snug line-clamp-2 group-hover:text-[#0284C7] transition-colors">
                                      <button
                                        type="button"
                                        onClick={() => openArticle(item.slug)}
                                        className="text-left"
                                      >
                                        {item.title}
                                      </button>
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                      {formatTanggal(item.published_at || item.event_start_at)}
                                    </p>
                                  </div>
                                </article>
                              </ScrollReveal>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* 4. AGENDA & KEGIATAN ORGANISASI */}
                  <section className="bg-slate-100/80 border-y border-slate-200/80 py-16 sm:py-20">
                    <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 space-y-8">
                      <ScrollReveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                        <div className="space-y-1.5">
                          <p className="text-xs font-semibold tracking-wider text-[#0284C7]">
                            Kalender Organisasi
                          </p>
                          <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A]">
                            Agenda &amp; Kegiatan Organisasi
                          </h2>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setContentTypeFilter('kegiatan');
                            navigateTab('publikasi');
                          }}
                          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#182B59] hover:text-[#0284C7] transition-colors whitespace-nowrap"
                        >
                          <span>Semua kegiatan</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </ScrollReveal>

                      {upcomingEvents.length === 0 ? (
                        <ScrollReveal>
                          <div className="bg-white border border-slate-200 rounded-2xl p-10 sm:p-12 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
                            <div className="flex items-start gap-4">
                              <div className="h-12 w-12 rounded-xl bg-[#182B59]/10 text-[#182B59] flex items-center justify-center shrink-0">
                                <Calendar className="w-6 h-6" />
                              </div>
                              <div className="space-y-1">
                                <h3 className="font-serif text-xl font-semibold text-[#0F172A]">
                                  Belum Ada Agenda Publik Mendatang
                                </h3>
                                <p className="text-sm text-slate-600 max-w-xl">
                                  Jadwal kegiatan terbuka, rapat konsolidasi, dan program kerja DPD maupun DPC yang telah dijadwalkan untuk publik akan tampil di bagian ini.
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => navigateTab('publikasi')}
                              className="px-4 py-2.5 text-xs font-semibold rounded-lg border border-slate-300 text-[#182B59] hover:bg-slate-50 transition-colors whitespace-nowrap"
                            >
                              Buka Arsip Publikasi
                            </button>
                          </div>
                        </ScrollReveal>
                      ) : (
                        <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                          {upcomingEvents.slice(0, 3).map((ev) => {
                            const dateStr = ev.event_start_at || ev.published_at;
                            const d = dateStr ? new Date(dateStr) : null;
                            const dayNum = d && !Number.isNaN(d.getTime()) ? d.getDate() : '--';
                            const monthShort =
                              d && !Number.isNaN(d.getTime())
                                ? d.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' })
                                : 'Jadwal';

                            return (
                              <StaggerItem key={ev.id}>
                                <article className="group h-full bg-white border border-slate-200 rounded-2xl p-6 hover:shadow-lg hover:-translate-y-0.5 transition-all duration-300 flex flex-col justify-between space-y-5">
                                  <div className="flex items-start gap-4">
                                    <div className="w-16 rounded-xl bg-[#182B59] text-white text-center py-2.5 px-2 shrink-0">
                                      <span className="block font-serif text-2xl font-semibold leading-none tabular-nums">
                                        {dayNum}
                                      </span>
                                      <span className="block text-[11px] text-sky-200 mt-1 leading-tight">
                                        {monthShort}
                                      </span>
                                    </div>
                                    <div className="space-y-1.5 min-w-0">
                                      <p className="text-xs font-semibold text-[#0284C7]">
                                        {ev.unit_name}
                                      </p>
                                      <h3 className="font-serif text-lg font-semibold text-[#0F172A] leading-snug group-hover:text-[#182B59]">
                                        <button
                                          type="button"
                                          onClick={() => openArticle(ev.slug)}
                                          className="text-left"
                                        >
                                          {ev.title}
                                        </button>
                                      </h3>
                                    </div>
                                  </div>
                                  <div className="space-y-2 text-xs text-slate-600 pt-3 border-t border-slate-100">
                                    {ev.event_location && (
                                      <p className="flex items-center gap-1.5">
                                        <MapPin className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                                        <span className="truncate">{ev.event_location}</span>
                                      </p>
                                    )}
                                    <p className="flex items-center gap-1.5">
                                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      <span>{formatTanggal(dateStr)}</span>
                                    </p>
                                  </div>
                                </article>
                              </StaggerItem>
                            );
                          })}
                        </StaggerGrid>
                      )}
                    </div>
                  </section>

                  {/* 5. JELAJAHI 8 DPC */}
                  <section
                    id="jelajahi-dpc"
                    className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-16 sm:py-20 space-y-8 scroll-mt-24"
                  >
                    <ScrollReveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold tracking-wider text-[#0284C7]">
                          Jaringan Wilayah Kerja
                        </p>
                        <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A]">
                          Jelajahi DPC
                        </h2>
                        <p className="text-sm text-slate-600 max-w-2xl">
                          Dewan Pengurus Cabang di bawah koordinasi SPKA DPD 9 Jember yang melayani anggota di seluruh lintas Daerah Operasi 9.
                        </p>
                      </div>
                    </ScrollReveal>

                    <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {dpcCards.map((dpc) => (
                        <StaggerItem key={dpc.key}>
                          <div className="relative h-64 group">
                            {isSuperadmin && (
                              <button
                                type="button"
                                aria-label={`Edit kartu ${dpc.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingDpcCard({
                                    key: dpc.key,
                                    name: dpc.name,
                                    regionLabel: dpc.regionLabel,
                                    image: dpc.image,
                                  });
                                }}
                                className="absolute top-3 right-3 z-20 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-[#0B1633]/85 hover:bg-[#0B1633] text-white border border-white/25 backdrop-blur-sm transition-colors shadow-md"
                              >
                                <Pencil className="w-3 h-3 text-amber-300" />
                                <span>Edit</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openDpcInStructure(dpc.name)}
                              className="w-full h-full rounded-2xl overflow-hidden relative text-left shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 focus-visible:outline-2 focus-visible:outline-[#0284C7]"
                            >
                              <img
                                src={dpc.image}
                                alt={dpc.imageAlt}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-[#0B1633]/92 via-[#0B1633]/40 to-transparent" />
                              <div className="absolute inset-x-0 bottom-0 p-5 text-white space-y-1.5">
                                <p className="text-[11px] font-medium text-sky-300">
                                  {dpc.regionLabel}
                                </p>
                                <h3 className="font-serif text-xl font-semibold leading-tight">
                                  {dpc.name}
                                </h3>
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 pt-1">
                                  <span>Jelajahi DPC</span>
                                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
                                </span>
                              </div>
                            </button>
                          </div>
                        </StaggerItem>
                      ))}
                    </StaggerGrid>
                  </section>

                  {/* 6. STRUKTUR ORGANISASI PREVIEW */}
                  <section className="bg-slate-100/70 border-y border-slate-200/80 py-16 sm:py-20">
                    <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 space-y-8">
                      <ScrollReveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                        <div className="space-y-1.5">
                          <p className="text-xs font-semibold tracking-wider text-[#0284C7]">
                            Tata Kelola Kepengurusan
                          </p>
                          <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A]">
                            Struktur Organisasi DPD 9 JEMBER
                          </h2>
                          <p className="text-sm text-slate-600 max-w-2xl">
                            Susunan hierarki resmi: Ketua, Wakil Ketua, Sekretaris &amp; Bendahara, serta jajaran pengurus yang telah ditetapkan tampil kepada publik.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateTab('struktur')}
                          className="group inline-flex items-center gap-1.5 text-sm font-semibold text-[#182B59] hover:text-[#0284C7] transition-colors whitespace-nowrap"
                        >
                          <span>Lihat struktur lengkap</span>
                          <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                        </button>
                      </ScrollReveal>

                      <ScrollReveal>
                        <BoardHierarchyTree
                          items={dpdStructure}
                          emptyMessage="Belum ada pengurus DPD yang ditetapkan tampil pada halaman publik. Data resmi akan tampil otomatis setelah disahkan di dashboard internal."
                        />
                      </ScrollReveal>
                    </div>
                  </section>

                  {/* 7. GALERI DOKUMENTASI */}
                  <section className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-16 sm:py-20 space-y-8">
                    <ScrollReveal className="space-y-1.5 border-b border-slate-200 pb-5">
                      <p className="text-xs font-semibold tracking-wider text-[#0284C7]">
                        Arsip Visual
                      </p>
                      <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A]">
                        Galeri Dokumentasi
                      </h2>
                      <p className="text-sm text-slate-600 max-w-2xl">
                        Klik gambar untuk memperbesar dokumentasi kegiatan, operasional, dan lingkungan kerja di wilayah Daop 9 Jember.
                      </p>
                    </ScrollReveal>

                    <StaggerGrid className="grid grid-cols-1 md:grid-cols-12 gap-4">
                      {galleryItems.map((img, idx) => {
                        const spanClass =
                          idx === 0
                            ? 'md:col-span-7 h-72 sm:h-80'
                            : idx === 1
                              ? 'md:col-span-5 h-72 sm:h-80'
                              : idx === 2
                                ? 'md:col-span-4 h-64'
                                : idx === 3
                                  ? 'md:col-span-4 h-64'
                                  : idx === 4
                                    ? 'md:col-span-4 h-64'
                                    : idx === 5
                                      ? 'md:col-span-6 h-64 sm:h-72'
                                      : 'md:col-span-6 h-64 sm:h-72';
                        const isUploaded = uploadedGalleryIds.has(img.id);
                        return (
                          <StaggerItem key={img.id} className={spanClass}>
                            <div className="relative w-full h-full group">
                              {isSuperadmin && isUploaded && (
                                <button
                                  type="button"
                                  aria-label={`Hapus foto galeri ${img.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDeleteGalleryItem(img.id);
                                  }}
                                  className="absolute top-3 right-3 z-20 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-red-600/90 hover:bg-red-700 text-white shadow-md transition-colors"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Hapus</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setLightboxItem(img)}
                                className="w-full h-full relative rounded-2xl overflow-hidden bg-slate-200 text-left focus-visible:outline-2 focus-visible:outline-[#0284C7]"
                              >
                                <img
                                  src={img.src}
                                  alt={img.title}
                                  referrerPolicy="no-referrer"
                                  loading="lazy"
                                  className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                                />
                                <div className="absolute inset-0 bg-gradient-to-t from-[#0B1633]/85 via-[#0B1633]/20 to-transparent opacity-90 group-hover:opacity-100 transition-opacity" />
                                <div className="absolute bottom-0 inset-x-0 p-5 text-white space-y-1">
                                  <p className="text-[11px] font-medium text-sky-300">
                                    {img.category}
                                    {img.location ? ` · ${img.location}` : ''}
                                  </p>
                                  <h3 className="font-serif text-lg font-semibold leading-snug">
                                    {img.title}
                                  </h3>
                                </div>
                              </button>
                            </div>
                          </StaggerItem>
                        );
                      })}
                    </StaggerGrid>
                  </section>

                  {/* 8. TRANSPARANSI KEUANGAN */}
                  <section className="bg-slate-100/80 border-y border-slate-200/80 py-16 sm:py-20">
                    <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20">
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
                        <ScrollReveal className="lg:col-span-5 space-y-5">
                          <div className="space-y-2">
                            <p className="text-xs font-semibold tracking-wider text-[#0284C7]">
                              Akuntabilitas Terbuka
                            </p>
                            <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A]">
                              Transparansi Keuangan Publik
                            </h2>
                          </div>
                          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                            Ringkasan pemasukan, pengeluaran, dan saldo yang tampil merupakan transaksi yang telah disetujui secara resmi untuk dipublikasikan. Bukti transaksi dan rincian internal tetap terlindungi.
                          </p>
                          <div className="flex items-center gap-2 text-xs text-slate-500">
                            <Landmark className="w-4 h-4 text-[#182B59]" />
                            <span>Periode laporan berjalan: Tahun {finYear}</span>
                          </div>
                          <div>
                            <button
                              type="button"
                              onClick={() => navigateTab('keuangan')}
                              className="group inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg bg-[#182B59] text-white hover:bg-[#0B1633] transition-colors"
                            >
                              <span>Lihat Laporan Lengkap</span>
                              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                            </button>
                          </div>
                        </ScrollReveal>

                        <ScrollReveal className="lg:col-span-7" delay={0.1}>
                          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
                            {financeData ? (
                              <>
                                {financeData.hasDummyData && (
                                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
                                    Catatan: Mencakup data contoh demonstrasi hingga laporan resmi disahkan.
                                  </p>
                                )}
                                <PublicFinanceChart
                                  totalIncome={financeData.summary.totalIncome}
                                  totalExpense={financeData.summary.totalExpense}
                                  balance={financeData.summary.balance}
                                />
                                <p className="text-xs text-slate-500 border-t border-slate-100 pt-4">
                                  Jumlah transaksi disetujui publik:{' '}
                                  <strong className="font-mono text-[#0F172A] tabular-nums">
                                    {financeData.summary.transactionCount}
                                  </strong>
                                </p>
                              </>
                            ) : (
                              <p className="text-sm text-slate-600">
                                Belum ada laporan keuangan yang disetujui untuk ditampilkan pada periode ini.
                              </p>
                            )}
                          </div>
                        </ScrollReveal>
                      </div>
                    </div>
                  </section>

                  {/* 9. KANAL ASPIRASI CTA */}
                  <section className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 pt-16 sm:pt-20">
                    <ScrollReveal>
                      <div className="relative overflow-hidden rounded-3xl bg-[#0B1633] text-white p-8 sm:p-12 lg:p-16">
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(2,132,199,0.35),transparent_55%),radial-gradient(circle_at_bottom_left,rgba(217,119,6,0.22),transparent_48%)]"
                        />
                        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                          <div className="lg:col-span-8 space-y-4">
                            <p className="text-xs font-semibold tracking-wider text-amber-300">
                              Kanal Aspirasi &amp; Pengaduan
                            </p>
                            <h2 className="font-serif text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold leading-tight text-white">
                              Suara Anda, Perhatian Kami.
                            </h2>
                            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                              Sampaikan aspirasi, saran, atau pengaduan secara aman dan terukur. Dalam mode anonim, sistem tidak menyimpan identitas maupun kontak pelapor pada database tiket ataupun log audit.
                            </p>
                          </div>
                          <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-3">
                            <button
                              type="button"
                              onClick={() => navigateTab('aspirasi')}
                              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold rounded-lg bg-[#D97706] text-white hover:bg-[#B45309] transition-colors whitespace-nowrap"
                            >
                              <span>Kirim Aspirasi</span>
                              <ArrowRight className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => navigateTab('aspirasi')}
                              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold rounded-lg bg-white/10 border border-white/25 text-white hover:bg-white/20 transition-colors whitespace-nowrap"
                            >
                              <span>Lihat Informasi Aspirasi</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </ScrollReveal>
                  </section>
                </div>
              )}

              {/* ================================================= */}
              {/* TAB: PUBLIKASI & KEGIATAN                         */}
              {/* ================================================= */}
              {tab === 'publikasi' && (
                <div>
                  <CorporatePageBanner
                    kicker="Portal Berita & Informasi Resmi"
                    title="Publikasi, Berita & Kegiatan"
                    description="Menampilkan konten berstatus terbit dan bervisibilitas publik dari DPD 9 JEMBER serta masing-masing DPC yang disetujui."
                  />

                  <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-10 sm:py-12 space-y-8">
                    {selectedSlug ? (
                      <div className="space-y-6">
                        <button
                          type="button"
                          onClick={() => setSelectedSlug(null)}
                          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-[#182B59]"
                        >
                          <ArrowLeft className="w-4 h-4" />
                          <span>Kembali ke daftar publikasi</span>
                        </button>

                        {detailError ? (
                          <div className="border border-slate-200 bg-white rounded-2xl p-10 text-center space-y-2">
                            <h2 className="font-serif text-2xl font-semibold">
                              Konten Tidak Ditemukan (404)
                            </h2>
                            <p className="text-sm text-slate-600">{detailError}</p>
                          </div>
                        ) : !detail ? (
                          <div className="h-56 bg-slate-200 animate-pulse rounded-2xl" />
                        ) : (
                          <article className="max-w-4xl mx-auto border border-slate-200 bg-white rounded-2xl p-6 sm:p-10 shadow-xs space-y-6">
                            <div className="space-y-3 border-b border-slate-200 pb-6">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span className="font-semibold text-[#D97706] capitalize">
                                  {detail.content_type}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{detail.category}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-[#182B59]">
                                  {detail.unit_name}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{formatTanggal(detail.published_at)}</span>
                                {detail.is_dummy === 1 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#D97706] font-medium">
                                      Contoh Demonstrasi (Bukan Data Resmi)
                                    </span>
                                  </>
                                )}
                              </div>
                              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F172A] leading-tight">
                                {detail.title}
                              </h2>
                              <p className="text-base text-slate-600 leading-relaxed">
                                {detail.summary}
                              </p>
                            </div>

                            {detail.content_type === 'kegiatan' &&
                              (detail.event_start_at || detail.event_location) && (
                                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 text-sm space-y-1.5">
                                  <div className="flex items-center gap-2 font-semibold text-[#182B59]">
                                    <Calendar className="w-4 h-4" />
                                    <span>Informasi Kegiatan Publik</span>
                                  </div>
                                  {detail.event_start_at && (
                                    <p className="text-slate-700">
                                      Waktu: {formatTanggal(detail.event_start_at)}
                                    </p>
                                  )}
                                  {detail.event_location && (
                                    <p className="text-slate-700">
                                      Lokasi: {detail.event_location}
                                    </p>
                                  )}
                                </div>
                              )}

                            {detail.photo_url && (
                              <figure className="space-y-2">
                                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100 max-h-[460px]">
                                  <img
                                    src={detail.photo_url}
                                    alt={detail.title}
                                    referrerPolicy="no-referrer"
                                    className="w-full max-h-[460px] object-cover"
                                  />
                                </div>
                                <figcaption className="text-xs font-serif italic text-slate-500">
                                  Dokumentasi {detail.content_type} — {detail.unit_name}
                                </figcaption>
                              </figure>
                            )}

                            <div className="max-w-none space-y-4 text-slate-800 leading-relaxed whitespace-pre-line text-base">
                              {detail.body}
                            </div>
                          </article>
                        )}
                      </div>
                    ) : (
                      <>
                        {/* Filters Toolbar */}
                        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                            {[
                              { val: '', label: 'Semua' },
                              { val: 'berita', label: 'Berita' },
                              { val: 'publikasi', label: 'Publikasi' },
                              { val: 'kegiatan', label: 'Kegiatan' },
                            ].map((f) => (
                              <button
                                key={f.val || 'all'}
                                type="button"
                                onClick={() => setContentTypeFilter(f.val)}
                                className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                                  contentTypeFilter === f.val
                                    ? 'bg-[#182B59] text-white shadow-xs font-semibold'
                                    : 'text-slate-700 hover:text-[#182B59]'
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <select
                              aria-label="Filter Unit Publikasi"
                              value={contentUnitFilter}
                              onChange={(e) => setContentUnitFilter(e.target.value)}
                              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
                            >
                              <option value="">Semua Unit (DPD &amp; DPC)</option>
                              {bootstrap?.units.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name}
                                </option>
                              ))}
                            </select>

                            <div className="relative flex-1 sm:flex-initial">
                              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                              <input
                                type="search"
                                aria-label="Cari publikasi"
                                value={contentSearch}
                                onChange={(e) => setContentSearch(e.target.value)}
                                placeholder="Cari judul atau kategori..."
                                className="w-full sm:w-64 pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
                              />
                            </div>
                          </div>
                        </div>

                        {contents.length === 0 ? (
                          <div className="border border-slate-200 bg-white rounded-2xl p-12 text-center space-y-2">
                            <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                            <p className="font-serif text-lg font-medium">
                              Tidak ada publikasi yang cocok
                            </p>
                            <p className="text-sm text-slate-600">
                              Coba ubah filter kategori, unit, atau kata kunci pencarian.
                            </p>
                          </div>
                        ) : (
                          <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {contents.map((item) => (
                              <StaggerItem key={item.id}>
                                <article className="group h-full bg-white border border-slate-200 rounded-2xl overflow-hidden hover:shadow-lg transition-all duration-300 flex flex-col justify-between">
                                  <div>
                                    <div className="aspect-[16/10] overflow-hidden bg-slate-100">
                                      <img
                                        src={item.photo_url || PUBLIC_MEDIA.governanceForum}
                                        alt={item.title}
                                        referrerPolicy="no-referrer"
                                        loading="lazy"
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                      />
                                    </div>
                                    <div className="p-6 space-y-2.5">
                                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                        <span className="font-semibold text-[#D97706] capitalize">
                                          {item.content_type}
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-medium text-[#182B59]">
                                          {item.unit_name}
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span>
                                          {formatTanggal(item.published_at || item.event_start_at)}
                                        </span>
                                      </div>
                                      <h2 className="font-serif text-xl font-semibold text-[#0F172A] leading-snug group-hover:text-[#0284C7] transition-colors">
                                        <button
                                          type="button"
                                          onClick={() => setSelectedSlug(item.slug)}
                                          className="text-left"
                                        >
                                          {item.title}
                                        </button>
                                      </h2>
                                      <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                                        {item.summary}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="px-6 pb-6 pt-2">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedSlug(item.slug)}
                                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#182B59] hover:text-[#0284C7] transition-colors"
                                    >
                                      <span>Baca selengkapnya</span>
                                      <ArrowRight className="w-4 h-4" />
                                    </button>
                                  </div>
                                </article>
                              </StaggerItem>
                            ))}
                          </StaggerGrid>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* ================================================= */}
              {/* TAB: STRUKTUR ORGANISASI & DPC                    */}
              {/* ================================================= */}
              {tab === 'struktur' && bootstrap && (
                <div>
                  <CorporatePageBanner
                    kicker="Tata Kelola Organisasi"
                    title="Struktur Organisasi & Susunan Pengurus"
                    description="Daftar unit organisasi serta susunan hierarki kepengurusan DPD 9 JEMBER dan seluruh DPC pada periode saat ini dan yang ditetapkan sesuai SK Penetapan."
                  />

                  <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-10 sm:py-12 space-y-14">
                    {/* Units Quick Jump */}
                    <section className="space-y-5">
                      <h2 className="font-serif text-2xl font-semibold text-[#0F172A]">
                        Unit Organisasi (DPD &amp; DPC)
                      </h2>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                        {bootstrap.units.map((u) => {
                          const isHighlighted =
                            selectedDpcKey &&
                            u.name.toLowerCase().includes(selectedDpcKey.replace('dpc ', ''));
                          return (
                            <div
                              key={u.id}
                              className={`border rounded-xl p-5 space-y-2 transition-all bg-white ${
                                isHighlighted
                                  ? 'border-[#0284C7] ring-2 ring-[#0284C7]/20 shadow-md'
                                  : 'border-slate-200 hover:shadow-sm'
                              }`}
                            >
                              <div className="flex items-center gap-2 text-xs text-slate-500">
                                <span className="font-mono font-semibold text-[#0284C7]">
                                  {u.unit_type}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{u.code}</span>
                                {u.is_dummy === 1 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#D97706] font-medium">
                                      Contoh Placeholder
                                    </span>
                                  </>
                                )}
                              </div>
                              <h3 className="font-serif text-lg font-semibold text-[#0F172A]">
                                {u.name}
                              </h3>
                              <p className="text-sm text-slate-600">
                                {u.description || 'Belum ada keterangan resmi.'}
                              </p>
                              <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 space-y-1">
                                <p>{u.address_placeholder || '[Alamat belum ditetapkan]'}</p>
                                <p>{u.contact_placeholder || '[Kontak belum ditetapkan]'}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>

                    {/* Hierarchy 1: DPD */}
                    <section className="space-y-6">
                      <div className="border-b border-slate-200 pb-3">
                        <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#182B59]">
                          Susunan Pengurus DPD 9 JEMBER
                        </h2>
                        <p className="text-sm text-slate-600 mt-1">
                          Hierarki kepengurusan Dewan Pengurus Daerah: Ketua, Wakil Ketua, Sekretaris &amp; Bendahara, serta jajaran pengurus.
                        </p>
                      </div>
                      <BoardHierarchyTree
                        items={dpdStructure}
                        emptyMessage="Belum ada pengurus DPD yang ditetapkan tampil pada halaman publik."
                      />
                    </section>

                    {/* Hierarchy 2: DPC */}
                    <section className="space-y-6">
                      <div className="border-b border-slate-200 pb-3">
                        <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0284C7]">
                          Susunan Pengurus DPC
                        </h2>
                        <p className="text-sm text-slate-600 mt-1">
                          Hierarki kepengurusan terpisah per Dewan Pengurus Cabang (DPC) di lingkungan DPD 9 JEMBER.
                        </p>
                      </div>

                      {dpcStructureByUnit.length === 0 ? (
                        <div className="border border-slate-200 bg-white rounded-xl p-8 text-sm text-slate-600">
                          Belum ada unit DPC yang ditetapkan untuk tampilan publik.
                        </div>
                      ) : (
                        <div className="space-y-8">
                          {dpcStructureByUnit.map(({ unit, items }) => {
                            const isHighlighted =
                              selectedDpcKey &&
                              unit.name.toLowerCase().includes(selectedDpcKey.replace('dpc ', ''));
                            return (
                              <div
                                key={unit.id}
                                ref={(el) => {
                                  dpcSectionRefs.current[unit.name] = el;
                                }}
                                className={`rounded-2xl p-6 sm:p-8 space-y-6 border transition-all ${
                                  isHighlighted
                                    ? 'bg-sky-50/50 border-[#0284C7] ring-2 ring-[#0284C7]/15'
                                    : 'bg-slate-50/80 border-slate-200'
                                }`}
                              >
                                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
                                  <h3 className="font-serif text-xl font-semibold text-[#0F172A]">
                                    {unit.name}
                                  </h3>
                                  <span className="font-mono text-xs text-[#0284C7]">
                                    {unit.code}
                                  </span>
                                </div>
                                <BoardHierarchyTree
                                  items={items}
                                  emptyMessage={`Belum ada pengurus ${unit.name} yang ditandai tampil pada halaman publik.`}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {/* ================================================= */}
              {/* TAB: LAPORAN KEUANGAN PUBLIK                      */}
              {/* ================================================= */}
              {tab === 'keuangan' && (
                <div>
                  <CorporatePageBanner
                    kicker="Akuntabilitas Organisasi"
                    title="Ringkasan Laporan Keuangan Publik"
                    description="Hanya menampilkan rekapitulasi transaksi yang telah disetujui untuk publikasi. Bukti transaksi, nomor rekening, dan rincian sensitif tetap terlindungi di sistem internal."
                  />

                  <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-10 sm:py-12 space-y-8">
                    {/* Filter Bar */}
                    <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center gap-3">
                      <select
                        aria-label="Filter Unit Keuangan"
                        value={finUnitId}
                        onChange={(e) => setFinUnitId(e.target.value)}
                        className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
                      >
                        <option value="">Semua Unit</option>
                        {bootstrap?.units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Filter Bulan"
                        value={finMonth}
                        onChange={(e) => setFinMonth(e.target.value)}
                        className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
                      >
                        <option value="">Semua Bulan</option>
                        {[
                          'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
                          'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
                        ].map((name, idx) => (
                          <option key={name} value={idx + 1}>
                            {name}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Filter Tahun"
                        value={finYear}
                        onChange={(e) => setFinYear(e.target.value)}
                        className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
                      >
                        <option value="">Semua Tahun</option>
                        <option value="2026">2026</option>
                        <option value="2025">2025</option>
                        <option value="2027">2027</option>
                      </select>
                    </div>

                    {financeLoading || !financeData ? (
                      <div className="h-48 bg-slate-200 animate-pulse rounded-2xl" />
                    ) : (
                      <>
                        {financeData.hasDummyData && (
                          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900">
                            Pemberitahuan: Data yang tampil saat ini mencakup contoh demonstrasi lokal untuk pengujian alur laporan publik. Angka resmi akan menggantikan data contoh setelah transaksi disahkan pengurus.
                          </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                          <div className="border border-slate-200 bg-white rounded-2xl p-6 space-y-1.5 shadow-2xs">
                            <p className="text-xs font-medium text-slate-500">Pemasukan</p>
                            <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#0284C7] tabular-nums">
                              {formatRupiah(financeData.summary.totalIncome)}
                            </p>
                          </div>
                          <div className="border border-slate-200 bg-white rounded-2xl p-6 space-y-1.5 shadow-2xs">
                            <p className="text-xs font-medium text-slate-500">Pengeluaran</p>
                            <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#D97706] tabular-nums">
                              {formatRupiah(financeData.summary.totalExpense)}
                            </p>
                          </div>
                          <div className="border border-slate-200 bg-white rounded-2xl p-6 space-y-1.5 shadow-2xs">
                            <p className="text-xs font-medium text-slate-500">Saldo Bersih</p>
                            <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#182B59] tabular-nums">
                              {formatRupiah(financeData.summary.balance)}
                            </p>
                          </div>
                        </div>

                        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
                          <h2 className="font-serif text-xl font-semibold text-[#0F172A]">
                            Visualisasi Perbandingan Keuangan
                          </h2>
                          <PublicFinanceChart
                            totalIncome={financeData.summary.totalIncome}
                            totalExpense={financeData.summary.totalExpense}
                            balance={financeData.summary.balance}
                          />
                        </div>

                        <div className="border border-slate-200 bg-white rounded-2xl overflow-hidden shadow-2xs">
                          <div className="px-6 py-4 border-b border-slate-200">
                            <h2 className="font-serif text-lg font-semibold text-[#0F172A]">
                              Rekapitulasi per Kategori
                            </h2>
                          </div>
                          {financeData.byCategory.length === 0 ? (
                            <div className="p-10 text-center text-sm text-slate-600">
                              Belum ada transaksi berstatus disetujui publik pada filter bulan/tahun yang dipilih.
                            </div>
                          ) : (
                            <div className="overflow-x-auto">
                              <table className="w-full min-w-[520px] text-sm text-left">
                                <thead className="bg-slate-50 text-slate-600 text-xs font-semibold">
                                  <tr>
                                    <th className="px-6 py-3.5">Kategori</th>
                                    <th className="px-6 py-3.5">Jenis</th>
                                    <th className="px-6 py-3.5 text-right">Jumlah</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200">
                                  {financeData.byCategory.map((row, idx) => (
                                    <tr
                                      key={`${row.categoryName}-${idx}`}
                                      className="hover:bg-slate-50 transition-colors"
                                    >
                                      <td className="px-6 py-4 font-medium text-[#0F172A]">
                                        {row.categoryName}
                                        {row.isDummy && (
                                          <span className="ml-2 text-xs text-[#D97706] font-normal">
                                            (Contoh Demonstrasi)
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-6 py-4 text-slate-600 capitalize">
                                        {row.txType}
                                      </td>
                                      <td className="px-6 py-4 text-right font-mono tabular-nums font-medium text-[#0F172A]">
                                        {formatRupiah(row.total)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        <p className="text-xs text-slate-500">{financeData.notice}</p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* ================================================= */}
              {/* TAB: ASPIRASI & LACAK TIKET                       */}
              {/* ================================================= */}
              {tab === 'aspirasi' && (
                <div>
                  <CorporatePageBanner
                    kicker="Suara Pekerja & Transparansi"
                    title="Suara Anda, Perhatian Kami."
                    description="Sampaikan aspirasi, saran, atau pengaduan terkait tata kelola organisasi. Mode anonim menjaga kerahasiaan identitas pelapor sepenuhnya."
                  />
                  <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-10 sm:py-12">
                    <PublicAspirationSection
                      units={bootstrap?.units || []}
                      anonymityBoundaryNote={bootstrap?.privacyPolicy?.anonymityBoundaryNote}
                    />
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <PublicFooter
        address={bootstrap?.organization.addressPlaceholder}
        contact={bootstrap?.organization.contactPlaceholder}
        hasActiveSession={hasActiveSession}
        onNavigateTab={navigateTab}
        onSelectDpc={openDpcInStructure}
        onOpenAuth={hasActiveSession ? onReturnDashboard : onOpenLogin}
      />

      <BackToTopButton />

      <PublicLightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />

      {isSuperadmin && (
        <>
          <HeroEditorModal
            open={heroEditorOpen}
            initialHero={resolvedHero}
            onClose={() => setHeroEditorOpen(false)}
            onSaved={(updated) => setPortalVisual(updated)}
          />
          <DpcCardEditorModal
            card={editingDpcCard}
            onClose={() => setEditingDpcCard(null)}
            onSaved={(updated) => setPortalVisual(updated)}
          />
        </>
      )}
    </div>
  );
}
