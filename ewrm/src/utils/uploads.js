const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../config');

const ALLOWED_MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf'
};

/**
 * Saves a base64 data URI (or raw base64 + mimeType) safely inside uploadDir.
 * Returns metadata including the relative URL path `/uploads/...`.
 */
function saveUploadedFile({ dataUrl, base64, mimeType, fileName = 'upload' }, uploadDir = config.UPLOAD_DIR) {
  let resolvedMime = mimeType;
  let rawBase64 = base64;

  if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
    const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl);
    if (!match) {
      throw Object.assign(new Error('Invalid data URL format for file upload.'), { statusCode: 400 });
    }
    resolvedMime = match[1].toLowerCase();
    rawBase64 = match[2];
  }

  const ext = ALLOWED_MIME_EXTENSIONS[resolvedMime];
  if (!ext) {
    throw Object.assign(
      new Error(`Unsupported file type "${resolvedMime}". Allowed: JPEG, PNG, WEBP, SVG, PDF.`),
      { statusCode: 400 }
    );
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length === 0) {
    throw Object.assign(new Error('Uploaded file is empty.'), { statusCode: 400 });
  }
  if (buffer.length > config.MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('Uploaded file exceeds 5 MB limit.'), { statusCode: 400 });
  }

  fs.mkdirSync(uploadDir, { recursive: true });
  const safeBase = path
    .basename(fileName, path.extname(fileName))
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40) || 'file';
  const storedName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safeBase}${ext}`;
  const fullPath = path.join(uploadDir, storedName);
  fs.writeFileSync(fullPath, buffer);

  return {
    file_name: `${safeBase}${ext}`,
    mime_type: resolvedMime,
    storage_reference: `/uploads/${storedName}`
  };
}

module.exports = {
  saveUploadedFile,
  ALLOWED_MIME_EXTENSIONS
};
