import React from 'react';
import { ArrowRight, MapPin, Phone } from 'lucide-react';
import { DPC_SHOWCASE_LIST } from './mediaAssets';
import type { PublicTab } from '../PublicPortal';

interface Props {
  address?: string;
  contact?: string;
  hasActiveSession: boolean;
  onNavigateTab: (tab: PublicTab) => void;
  onSelectDpc: (dpcName: string) => void;
  onOpenAuth: () => void;
}

export function PublicFooter({
  address,
  contact,
  hasActiveSession,
  onNavigateTab,
  onSelectDpc,
  onOpenAuth,
}: Props) {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-[#0B1633] text-slate-300 mt-20">
      <div className="h-1 w-full bg-gradient-to-r from-[#182B59] via-[#0284C7] to-[#D97706]" />
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-14 2xl:px-20 py-14 sm:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 lg:gap-8">
          {/* Brand column */}
          <div className="lg:col-span-4 space-y-4">
            <button
              type="button"
              onClick={() => onNavigateTab('beranda')}
              className="flex items-center gap-3 text-left group"
            >
              <img
                src="/assets/aistudio/image_64a08bc7_b462fd0e.png"
                alt="Logo SISPKA DPD 9 JEMBER"
                className="h-11 w-11 rounded-lg object-cover bg-white p-0.5 shrink-0"
              />
              <div>
                <p className="font-serif text-lg font-semibold text-white tracking-tight group-hover:text-sky-300 transition-colors">
                  SISPKA DPD 9 JEMBER
                </p>
                <p className="text-xs text-sky-300/90">
                  Serikat Pekerja Kereta Api
                </p>
              </div>
            </button>
            <p className="text-sm text-slate-400 leading-relaxed max-w-sm">
              Sistem Informasi dan Administrasi Organisasi SPKA Dewan Pengurus Daerah 9 Jember untuk publikasi resmi, tata kelola kepengurusan, transparansi keuangan, serta kanal aspirasi anggota.
            </p>
            <div className="pt-2 space-y-2 text-xs text-slate-400">
              {address && (
                <p className="flex items-start gap-2">
                  <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                  <span>{address}</span>
                </p>
              )}
              {contact && (
                <p className="flex items-start gap-2">
                  <Phone className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                  <span>{contact}</span>
                </p>
              )}
            </div>
          </div>

          {/* Navigation */}
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-sm font-semibold text-white tracking-wide">Navigasi</h3>
            <ul className="space-y-2.5 text-sm">
              {(
                [
                  ['beranda', 'Beranda'],
                  ['publikasi', 'Publikasi'],
                  ['struktur', 'Struktur Organisasi'],
                  ['keuangan', 'Keuangan'],
                  ['aspirasi', 'Kanal Aspirasi'],
                ] as Array<[PublicTab, string]>
              ).map(([id, label]) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(id)}
                    className="text-slate-400 hover:text-white transition-colors"
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* DPC List */}
          <div className="lg:col-span-4 space-y-4">
            <h3 className="text-sm font-semibold text-white tracking-wide">
              Dewan Pengurus Cabang (DPC)
            </h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
              {DPC_SHOWCASE_LIST.map((dpc) => (
                <button
                  key={dpc.key}
                  type="button"
                  onClick={() => onSelectDpc(dpc.name)}
                  className="text-left text-slate-400 hover:text-sky-300 transition-colors"
                >
                  {dpc.name}
                </button>
              ))}
            </div>
          </div>

          {/* Internal Portal */}
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-sm font-semibold text-white tracking-wide">Akses Internal</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Pengurus dan anggota terdaftar dapat mengakses dashboard administrasi, e-voting, dan arsip organisasi.
            </p>
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0284C7] text-white hover:bg-[#0369A1] transition-colors whitespace-nowrap"
            >
              <span>{hasActiveSession ? 'Buka Dashboard' : 'Masuk Dashboard'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <p>© {currentYear} SPKA DPD 9 JEMBER. All Right Reserved.</p>
          <p>Portal Informasi Resmi · Serikat Pekerja Kereta Api</p>
        </div>
      </div>
    </footer>
  );
}
