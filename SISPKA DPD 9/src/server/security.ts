import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

const CONFIGURED_SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : null;

const RUNTIME_SESSION_SECRET =
  CONFIGURED_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  return RUNTIME_SESSION_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `${salt}:${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

export function generateRandomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function hashToken(rawToken: string): string {
  if (CONFIGURED_SESSION_SECRET) {
    return crypto.createHmac('sha256', CONFIGURED_SESSION_SECRET).update(rawToken).digest('hex');
  }
  // rawToken has high CSPRNG entropy (96–256 bits); deterministic SHA-256 preserves active sessions across server restarts
  return sha256Hex(rawToken);
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateRandomCode(prefix: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += alphabet[bytes[i] % alphabet.length];
    part2 += alphabet[bytes[i + 4] % alphabet.length];
  }
  return `${prefix}-${part1}-${part2}`;
}

export function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'konten'}-${suffix}`;
}

export function resolveSafeUploadPath(uploadBaseDir: string, storageKey: string): string {
  const resolvedBase = path.resolve(uploadBaseDir);
  if (!fs.existsSync(resolvedBase)) {
    fs.mkdirSync(resolvedBase, { recursive: true });
  }
  const safeKey = path.basename(storageKey);
  const resolvedTarget = path.resolve(resolvedBase, safeKey);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Jalur berkas tidak diizinkan.');
  }
  return resolvedTarget;
}

export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/csv',
]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
};

export function isAllowedUploadFile(mimeType: string, originalName: string): boolean {
  const normalizedMime = (mimeType || '').toLowerCase().trim();
  const ext = path.extname(originalName || '').toLowerCase();
  if (ALLOWED_UPLOAD_MIME_TYPES.has(normalizedMime)) {
    return true;
  }
  if (
    (!normalizedMime || normalizedMime === 'application/octet-stream') &&
    Object.prototype.hasOwnProperty.call(EXTENSION_MIME_MAP, ext)
  ) {
    return true;
  }
  return false;
}

export function getNormalizedUploadMimeType(mimeType: string, originalName: string): string {
  const normalizedMime = (mimeType || '').toLowerCase().trim();
  if (normalizedMime === 'image/jpg') return 'image/jpeg';
  if (normalizedMime === 'application/x-pdf') return 'application/pdf';
  if (ALLOWED_UPLOAD_MIME_TYPES.has(normalizedMime)) {
    return normalizedMime;
  }
  const ext = path.extname(originalName || '').toLowerCase();
  return EXTENSION_MIME_MAP[ext] || 'application/octet-stream';
}

export function sanitizeOriginalFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'lampiran';
}
