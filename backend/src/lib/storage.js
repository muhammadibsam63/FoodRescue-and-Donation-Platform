// Server-only image storage.
//
// Provider chain, in order:
//   1. Cloudinary    — when CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY /
//                      CLOUDINARY_API_SECRET are all set (lib/cloudinary.js).
//   2. Vercel Blob   — when BLOB_READ_WRITE_TOKEN is set. Uploaded over the
//                      Blob REST API so no extra SDK dependency is needed.
//   3. Local disk    — development only (public/uploads). Never used on
//                      Vercel, where the filesystem is read-only/ephemeral.
//
// Secrets are read from process.env on the server only and are never
// returned to the client or included in error messages.
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { isCloudinaryConfigured, uploadToCloudinary } from './cloudinary.js';

export const CLOUDINARY_ENV_VARS = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
export const BLOB_ENV_VAR = 'BLOB_READ_WRITE_TOKEN';

const SIGNATURES = [
  { ext: 'jpg', label: 'JPEG', contentType: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', label: 'PNG', contentType: 'image/png', test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  {
    ext: 'webp',
    label: 'WebP',
    contentType: 'image/webp',
    test: (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

// Pure helper: identify an image from its magic bytes. Returns
// { ext, label, contentType } or null when the bytes are not a supported
// image. Accepts Buffer / Uint8Array.
export function detectImageType(buffer) {
  if (!buffer || typeof buffer.length !== 'number' || buffer.length < 4) return null;
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const signature = SIGNATURES.find((s) => s.test(bytes));
  if (!signature) return null;
  const { ext, label, contentType } = signature;
  return { ext, label, contentType };
}

function missingCloudinaryVars(env) {
  return CLOUDINARY_ENV_VARS.filter((name) => !env[name]);
}

// Describes which provider an upload would use right now, without exposing
// any secret values. `provider` is 'cloudinary' | 'vercel-blob' | 'local'
// | null (nothing usable — serverless hosting with no provider configured).
export function storageStatus(env = process.env) {
  const cloudinaryMissing = missingCloudinaryVars(env);
  const cloudinaryConfigured = cloudinaryMissing.length === 0;
  const blobConfigured = Boolean(env[BLOB_ENV_VAR]);
  const onVercel = Boolean(env.VERCEL);

  let provider = null;
  if (cloudinaryConfigured) provider = 'cloudinary';
  else if (blobConfigured) provider = 'vercel-blob';
  else if (!onVercel) provider = 'local';

  return {
    provider,
    configured: provider !== null,
    cloudinary: { configured: cloudinaryConfigured, missing: cloudinaryMissing },
    blob: { configured: blobConfigured, missing: blobConfigured ? [] : [BLOB_ENV_VAR] },
    onVercel,
  };
}

export class StorageNotConfiguredError extends Error {
  constructor(status) {
    const missing = [...status.cloudinary.missing, ...status.blob.missing];
    super(
      `Image uploads are not configured on this server. Missing environment variables: ${missing.join(', ')}. ` +
        'Add them in the hosting settings, or paste an image URL instead.'
    );
    this.name = 'StorageNotConfiguredError';
    this.missing = missing;
  }
}

async function uploadToVercelBlob(buffer, { ext, contentType }) {
  const token = process.env[BLOB_ENV_VAR];
  const pathname = `donations/${crypto.randomBytes(12).toString('hex')}.${ext}`;
  let res;
  try {
    res = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-api-version': '7',
        'x-content-type': contentType,
        'x-add-random-suffix': '1',
        'x-cache-control-max-age': '31536000',
      },
      body: buffer,
    });
  } catch {
    const error = new Error('Could not reach image storage. Please try again.');
    error.userSafe = true;
    throw error;
  }

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.url) {
    // Never include the token or raw provider payload in the error.
    const detail = typeof data?.error?.message === 'string' ? data.error.message : '';
    const error = new Error(
      `Image storage rejected the upload (HTTP ${res.status})${detail ? `: ${detail}` : ''}. Please try again.`
    );
    error.userSafe = true;
    throw error;
  }
  return data.url;
}

async function uploadToLocalDisk(buffer, { ext }) {
  const dir = path.join(process.cwd(), 'public', 'uploads');
  await mkdir(dir, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  await writeFile(path.join(dir, filename), buffer);
  return `/uploads/${filename}`;
}

// Uploads an already-validated image buffer. Returns { url, provider }.
// Throws StorageNotConfiguredError when no provider is available (serverless
// hosting without Cloudinary or Blob), and a plain Error with a user-safe
// message when the chosen provider fails.
export async function uploadImage(buffer, { ext, contentType } = {}) {
  const detected = detectImageType(buffer);
  const type = {
    ext: ext || detected?.ext,
    contentType: contentType || detected?.contentType,
  };
  if (!type.ext || !type.contentType) {
    throw new Error('Only JPEG, PNG or WebP images are allowed.');
  }

  const status = storageStatus();
  if (!status.configured) throw new StorageNotConfiguredError(status);

  if (status.provider === 'cloudinary') {
    const result = await uploadToCloudinary(buffer, 'foodbridge/donations');
    return { url: result.secure_url, provider: 'cloudinary' };
  }
  if (status.provider === 'vercel-blob') {
    const url = await uploadToVercelBlob(buffer, type);
    return { url, provider: 'vercel-blob' };
  }
  const url = await uploadToLocalDisk(buffer, type);
  return { url, provider: 'local' };
}

export { isCloudinaryConfigured };
