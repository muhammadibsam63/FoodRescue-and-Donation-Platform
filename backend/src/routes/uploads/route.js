import { requireUser, ok, fail, checkRate } from '../../lib/api.js';
import { detectImageType, uploadImage, StorageNotConfiguredError } from '../../lib/storage.js';

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req) {
  const auth = await requireUser();
  if (auth.response) return auth.response;
  const limited = checkRate(req, 'upload', { limit: 40, windowMs: 60 * 60 * 1000, key: auth.user.id });
  if (limited) return limited;

  try {
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      return fail('Choose an image file to upload.', 400);
    }
    if (file.size > MAX_BYTES) return fail('Image is too large. The maximum size is 5 MB.', 413);
    if (file.size === 0) return fail('The image file is empty.', 400);

    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectImageType(buffer);
    if (!detected) return fail('Only JPEG, PNG or WebP images are allowed.', 415);
    // Declared MIME must agree with the magic bytes when the browser sends one.
    if (file.type && file.type !== detected.contentType && !(detected.ext === 'jpg' && file.type === 'image/jpg')) {
      return fail('The image type does not match the file contents.', 415);
    }

    // Provider chain (Cloudinary > Vercel Blob > local dev disk) lives in
    // lib/storage.js. On serverless hosting with neither provider configured
    // it throws StorageNotConfiguredError naming the missing env vars.
    const { url, provider } = await uploadImage(buffer, { ext: detected.ext, contentType: detected.contentType });
    return ok({ url, provider });
  } catch (error) {
    if (error instanceof StorageNotConfiguredError) {
      return fail(error.message, 503, { code: 'STORAGE_NOT_CONFIGURED', missing: error.missing });
    }
    console.error('[upload] Failed:', error.message);
    // Provider errors flagged userSafe carry a clear, secret-free message.
    if (error.userSafe) return fail(error.message, 502);
    return fail('Upload failed. Please try again.', 500);
  }
}
