import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectImageType, storageStatus, StorageNotConfiguredError } from '../../lib/storage.js';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const webp = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
]);

test('detectImageType recognises JPEG, PNG and WebP magic bytes', () => {
  assert.deepEqual(detectImageType(jpeg), { ext: 'jpg', label: 'JPEG', contentType: 'image/jpeg' });
  assert.deepEqual(detectImageType(png), { ext: 'png', label: 'PNG', contentType: 'image/png' });
  assert.deepEqual(detectImageType(webp), { ext: 'webp', label: 'WebP', contentType: 'image/webp' });
  // Uint8Array input works too (not just Buffer).
  assert.equal(detectImageType(new Uint8Array(png)).ext, 'png');
});

test('detectImageType rejects non-images and truncated data', () => {
  assert.equal(detectImageType(Buffer.from('GIF89a......', 'ascii')), null);
  assert.equal(detectImageType(Buffer.from('<?xml version="1.0"?>', 'ascii')), null);
  assert.equal(detectImageType(Buffer.from('RIFF....WAVE', 'ascii')), null);
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8])), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
  assert.equal(detectImageType(null), null);
  assert.equal(detectImageType(undefined), null);
});

const cloudinaryEnv = {
  CLOUDINARY_CLOUD_NAME: 'demo-cloud',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
};

test('storageStatus prefers Cloudinary when fully configured', () => {
  const status = storageStatus({ ...cloudinaryEnv, BLOB_READ_WRITE_TOKEN: 'token', VERCEL: '1' });
  assert.equal(status.provider, 'cloudinary');
  assert.equal(status.configured, true);
  assert.deepEqual(status.cloudinary, { configured: true, missing: [] });
  assert.equal(status.blob.configured, true);
});

test('storageStatus falls back to Vercel Blob and names missing Cloudinary vars', () => {
  // The production situation: no Cloudinary env, Blob token connected.
  const status = storageStatus({ BLOB_READ_WRITE_TOKEN: 'token', VERCEL: '1' });
  assert.equal(status.provider, 'vercel-blob');
  assert.equal(status.configured, true);
  assert.deepEqual(status.cloudinary.missing, [
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ]);
  assert.deepEqual(status.blob, { configured: true, missing: [] });
});

test('storageStatus names only the Cloudinary vars that are actually missing', () => {
  const status = storageStatus({ CLOUDINARY_CLOUD_NAME: 'demo-cloud', BLOB_READ_WRITE_TOKEN: 'token', VERCEL: '1' });
  assert.equal(status.provider, 'vercel-blob');
  assert.deepEqual(status.cloudinary.missing, ['CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']);
});

test('storageStatus uses local disk only outside Vercel', () => {
  const local = storageStatus({});
  assert.equal(local.provider, 'local');
  assert.equal(local.configured, true);
  assert.equal(local.onVercel, false);

  const serverless = storageStatus({ VERCEL: '1' });
  assert.equal(serverless.provider, null);
  assert.equal(serverless.configured, false);
  assert.deepEqual(serverless.blob.missing, ['BLOB_READ_WRITE_TOKEN']);
});

test('storageStatus never exposes secret values', () => {
  const status = storageStatus({ ...cloudinaryEnv, BLOB_READ_WRITE_TOKEN: 'super-secret-token', VERCEL: '1' });
  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes('super-secret-token'));
  assert.ok(!serialized.includes('secret'));
});

test('StorageNotConfiguredError names missing vars without leaking values', () => {
  const error = new StorageNotConfiguredError(storageStatus({ VERCEL: '1' }));
  assert.match(error.message, /CLOUDINARY_CLOUD_NAME/);
  assert.match(error.message, /CLOUDINARY_API_KEY/);
  assert.match(error.message, /CLOUDINARY_API_SECRET/);
  assert.match(error.message, /BLOB_READ_WRITE_TOKEN/);
  assert.deepEqual(error.missing, [
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
    'BLOB_READ_WRITE_TOKEN',
  ]);
});
