export const MAX_PORTAL_IMAGE_BYTES = 1024 * 1024; // 1 MB
export const MAX_GALLERY_VISIBLE = 7;

export interface PortalHeroConfig {
  kicker?: string;
  headline?: string;
  subheadline?: string;
  sideTitle?: string;
  sideCaption?: string;
  bgImageUrl?: string;
  sideImageUrl?: string;
}

export interface PortalDpcOverride {
  key: string;
  name?: string;
  regionLabel?: string;
  imageUrl?: string;
  updatedAt?: string;
}

export interface PortalGalleryEntry {
  id: string;
  src: string;
  title: string;
  caption: string;
  category: string;
  location?: string;
  uploadedAt: string;
  source?: 'hero_bg' | 'hero_side' | 'dpc' | 'publication';
}

export interface PortalVisualConfig {
  hero?: PortalHeroConfig;
  dpcOverrides?: Record<string, PortalDpcOverride>;
  gallery?: PortalGalleryEntry[];
}

const ALLOWED_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

export function isValidPortalImageDataUrl(value: string): boolean {
  return ALLOWED_IMAGE_DATA_URL_RE.test(value.trim());
}

export function estimateDataUrlBytes(value: string): number {
  const match = value.trim().match(ALLOWED_IMAGE_DATA_URL_RE);
  if (!match) return -1;
  const b64 = match[2];
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}
