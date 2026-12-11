import QRCode from 'qrcode';

/**
 * Generates a PNG data URL QR code for official fee receipt verification.
 */
export async function generateQrDataUrl(payload: string): Promise<string | null> {
  try {
    return await QRCode.toDataURL(payload, { width: 280, margin: 1 });
  } catch {
    return null;
  }
}
