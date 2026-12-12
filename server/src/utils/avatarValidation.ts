export const MAX_AVATAR_BYTES = 100 * 1024;
export const MAX_AVATAR_DIMENSION = 256;

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const STANDALONE_MARKERS = new Set([0x00, 0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8]);

export interface JpegDimensions {
  width: number;
  height: number;
}

export function extractJpegDimensions(buf: Buffer): JpegDimensions | null {
  if (buf.length < 24 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }

  let pos = 2;
  let dimensions: JpegDimensions | null = null;
  let sawScan = false;

  while (pos < buf.length) {
    while (pos < buf.length && buf[pos] !== 0xff) {
      pos += 1;
    }
    while (pos < buf.length && buf[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= buf.length) break;

    const marker = buf[pos];
    pos += 1;

    if (marker === 0xd9) {
      break;
    }
    if (STANDALONE_MARKERS.has(marker)) {
      continue;
    }
    if (marker === 0xda) {
      sawScan = true;
      break;
    }

    if (pos + 2 > buf.length) return null;
    const segmentLength = buf.readUInt16BE(pos);
    if (segmentLength < 2 || pos + segmentLength > buf.length) {
      return null;
    }

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) return null;
      const height = buf.readUInt16BE(pos + 3);
      const width = buf.readUInt16BE(pos + 5);
      if (width < 1 || height < 1) return null;
      dimensions = { width, height };
    }

    pos += segmentLength;
  }

  if (!dimensions) return null;

  // Verify End-Of-Image (FF D9) exists in the trailing bytes of the JPEG stream
  const eoiIdx = buf.lastIndexOf(Buffer.from([0xff, 0xd9]));
  if (eoiIdx === -1 || (sawScan && eoiIdx < pos)) {
    return null;
  }

  return dimensions;
}

export function parseAndValidateJpegDataUri(
  raw: string | null
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (raw === null) {
    return { valid: true, value: null };
  }

  const trimmed = raw.trim();
  if (trimmed.length > 150_000) {
    return { valid: false, error: 'Profile photo exceeds the maximum allowed 100 KB size' };
  }

  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      error: 'Profile photo must be a valid JPEG data URI (data:image/jpeg;base64,...)',
    };
  }

  const b64 = match[1];
  if (b64.length % 4 !== 0) {
    return { valid: false, error: 'Invalid base64 image payload' };
  }

  const decoded = Buffer.from(b64, 'base64');
  if (decoded.length === 0 || decoded.length > MAX_AVATAR_BYTES) {
    return { valid: false, error: 'Profile photo must be 100 KB or smaller after compression' };
  }
  if (decoded.toString('base64') !== b64) {
    return { valid: false, error: 'Malformed base64 image payload' };
  }

  const dims = extractJpegDimensions(decoded);
  if (!dims) {
    return { valid: false, error: 'Uploaded file is not a valid JPEG image' };
  }
  if (dims.width > MAX_AVATAR_DIMENSION || dims.height > MAX_AVATAR_DIMENSION) {
    return {
      valid: false,
      error: `Profile photo dimensions must not exceed ${MAX_AVATAR_DIMENSION}x${MAX_AVATAR_DIMENSION} pixels`,
    };
  }

  return { valid: true, value: `data:image/jpeg;base64,${decoded.toString('base64')}` };
}
