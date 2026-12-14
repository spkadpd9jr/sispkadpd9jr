import React, { useEffect, useState } from 'react';
import { ImagePlus, Save, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  MAX_PORTAL_IMAGE_BYTES,
  type PortalHeroConfig,
  type PortalVisualConfig,
} from '../../shared/portalVisual';

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      reject(new Error('Format foto harus JPG, PNG, atau WEBP.'));
      return;
    }
    if (file.size > MAX_PORTAL_IMAGE_BYTES) {
      reject(new Error('Ukuran foto maksimal 1 MB. Silakan pilih file yang lebih kecil.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(file);
  });
}

interface HeroEditorModalProps {
  open: boolean;
  initialHero: Required<Pick<PortalHeroConfig, 'kicker' | 'headline' | 'subheadline' | 'sideTitle' | 'sideCaption' | 'bgImageUrl' | 'sideImageUrl'>>;
  onClose: () => void;
  onSaved: (updated: PortalVisualConfig) => void;
}

export function HeroEditorModal({ open, initialHero, onClose, onSaved }: HeroEditorModalProps) {
  const [kicker, setKicker] = useState(initialHero.kicker);
  const [headline, setHeadline] = useState(initialHero.headline);
  const [subheadline, setSubheadline] = useState(initialHero.subheadline);
  const [sideTitle, setSideTitle] = useState(initialHero.sideTitle);
  const [sideCaption, setSideCaption] = useState(initialHero.sideCaption);
  const [bgDataUrl, setBgDataUrl] = useState<string | undefined>(undefined);
  const [sideDataUrl, setSideDataUrl] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setKicker(initialHero.kicker);
    setHeadline(initialHero.headline);
    setSubheadline(initialHero.subheadline);
    setSideTitle(initialHero.sideTitle);
    setSideCaption(initialHero.sideCaption);
    setBgDataUrl(undefined);
    setSideDataUrl(undefined);
    setError(null);
  }, [open, initialHero]);

  if (!open) return null;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>, target: 'bg' | 'side') {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await readImageAsDataUrl(file);
      if (target === 'bg') setBgDataUrl(dataUrl);
      else setSideDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat gambar.');
      e.target.value = '';
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ portalVisual: PortalVisualConfig }>(
        '/api/internal/portal-visual/hero',
        {
          method: 'PUT',
          body: {
            kicker,
            headline,
            subheadline,
            sideTitle,
            sideCaption,
            bgImageDataUrl: bgDataUrl,
            sideImageDataUrl: sideDataUrl,
          },
        }
      );
      onSaved(res.portalVisual);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan Hero.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Tampilan Hero Beranda"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0B1633]/75 backdrop-blur-xs p-4 flex items-center justify-center overflow-y-auto"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <h2 className="font-serif text-lg font-semibold text-[#182B59]">
              Edit Hero Beranda
            </h2>
            <p className="text-xs text-slate-500">
              Khusus Superadmin · Foto baru maksimal 1 MB dan otomatis masuk ke Galeri Dokumentasi.
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup modal edit hero"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2" role="alert">
              {error}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Foto Latar Hero (maks. 1 MB)
              </label>
              <div className="aspect-[16/9] rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                <img
                  src={bgDataUrl || initialHero.bgImageUrl}
                  alt="Pratinjau latar hero"
                  className="w-full h-full object-cover"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5 text-[#0284C7]" />
                <span>Pilih Foto Latar</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleFileChange(e, 'bg')}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Foto Kartu Samping (maks. 1 MB)
              </label>
              <div className="aspect-[16/9] rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                <img
                  src={sideDataUrl || initialHero.sideImageUrl}
                  alt="Pratinjau kartu samping hero"
                  className="w-full h-full object-cover"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5 text-[#0284C7]" />
                <span>Pilih Foto Kartu</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleFileChange(e, 'side')}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="hero-kicker" className="block text-xs font-semibold text-slate-700 mb-1">
              Label Atas (Kicker)
            </label>
            <input
              id="hero-kicker"
              type="text"
              value={kicker}
              onChange={(e) => setKicker(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
            />
          </div>

          <div>
            <label htmlFor="hero-headline" className="block text-xs font-semibold text-slate-700 mb-1">
              Headline Utama
            </label>
            <textarea
              id="hero-headline"
              required
              rows={2}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
            />
          </div>

          <div>
            <label htmlFor="hero-subheadline" className="block text-xs font-semibold text-slate-700 mb-1">
              Subheadline
            </label>
            <textarea
              id="hero-subheadline"
              rows={2}
              value={subheadline}
              onChange={(e) => setSubheadline(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="hero-side-title" className="block text-xs font-semibold text-slate-700 mb-1">
                Judul Kartu Samping
              </label>
              <input
                id="hero-side-title"
                type="text"
                value={sideTitle}
                onChange={(e) => setSideTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
              />
            </div>
            <div>
              <label htmlFor="hero-side-caption" className="block text-xs font-semibold text-slate-700 mb-1">
                Keterangan Kartu Samping
              </label>
              <input
                id="hero-side-caption"
                type="text"
                value={sideCaption}
                onChange={(e) => setSideCaption(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
              />
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#182B59] rounded-lg hover:bg-[#0B1633] disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

interface DpcCardEditorModalProps {
  card: {
    key: string;
    name: string;
    regionLabel: string;
    image: string;
  } | null;
  onClose: () => void;
  onSaved: (updated: PortalVisualConfig) => void;
}

export function DpcCardEditorModal({ card, onClose, onSaved }: DpcCardEditorModalProps) {
  const [name, setName] = useState('');
  const [regionLabel, setRegionLabel] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!card) return;
    setName(card.name);
    setRegionLabel(card.regionLabel);
    setImageDataUrl(undefined);
    setError(null);
  }, [card]);

  if (!card) return null;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setImageDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat gambar.');
      e.target.value = '';
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!card) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ portalVisual: PortalVisualConfig }>(
        `/api/internal/portal-visual/dpc/${encodeURIComponent(card.key)}`,
        {
          method: 'PUT',
          body: {
            name,
            regionLabel,
            imageDataUrl,
          },
        }
      );
      onSaved(res.portalVisual);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan kartu DPC.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${card.name}`}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0B1633]/75 backdrop-blur-xs p-4 flex items-center justify-center overflow-y-auto"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <h2 className="font-serif text-lg font-semibold text-[#182B59]">
              Edit Kartu {card.name}
            </h2>
            <p className="text-xs text-slate-500">
              Khusus Superadmin · Foto maks. 1 MB dan otomatis masuk ke Galeri Dokumentasi.
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup modal edit kartu DPC"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2" role="alert">
              {error}
            </p>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Foto Kartu DPC (JPG/PNG/WEBP, maks. 1 MB)
            </label>
            <div className="aspect-[16/10] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              <img
                src={imageDataUrl || card.image}
                alt={`Pratinjau ${card.name}`}
                className="w-full h-full object-cover"
              />
            </div>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer">
              <ImagePlus className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Ganti Foto Kartu</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          </div>

          <div>
            <label htmlFor="dpc-card-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Nama Tampilan DPC
            </label>
            <input
              id="dpc-card-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
            />
          </div>

          <div>
            <label htmlFor="dpc-card-region" className="block text-xs font-semibold text-slate-700 mb-1">
              Keterangan Wilayah
            </label>
            <input
              id="dpc-card-region"
              type="text"
              value={regionLabel}
              onChange={(e) => setRegionLabel(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0284C7]"
            />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#182B59] rounded-lg hover:bg-[#0B1633] disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Kartu'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
