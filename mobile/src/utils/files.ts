import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { buildApiUrl, getAuthHeaders } from '@/api/client';

export const MAX_SPREADSHEET_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface PickedSpreadsheetAsset {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
  size?: number | null;
  file?: Blob;
}

export function resolveSpreadsheetMimeType(filename: string, reportedMimeType?: string | null): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.xls')) {
    return 'application/vnd.ms-excel';
  }
  if (lower.endsWith('.csv')) {
    return 'text/csv';
  }
  return reportedMimeType?.trim() || 'application/octet-stream';
}

/**
 * Builds a multipart/form-data payload compatible with both Expo SDK 58 Winter fetch
 * (`convertFormDataAsync` expects `Blob` or `{ name, type, bytes() }`, not `{ uri }`)
 * and Web `File`/`Blob`.
 */
export async function buildSpreadsheetUploadFormData(
  asset: PickedSpreadsheetAsset,
  platformOs: string = Platform.OS
): Promise<{ formData: FormData; filename: string; mimeType: string }> {
  const filename = (asset.name || 'students-import.xlsx').trim();
  if (!/\.(xlsx|xls|csv)$/i.test(filename)) {
    throw new Error('Only .xlsx, .xls, and .csv files are supported.');
  }
  if (typeof asset.size === 'number' && asset.size > MAX_SPREADSHEET_UPLOAD_BYTES) {
    throw new Error('Selected file exceeds the 10 MB size limit.');
  }

  const mimeType = resolveSpreadsheetMimeType(filename, asset.mimeType);
  const formData = new FormData();

  if (platformOs === 'web' && asset.file) {
    if (asset.file.size > MAX_SPREADSHEET_UPLOAD_BYTES) {
      throw new Error('Selected file exceeds the 10 MB size limit.');
    }
    if (asset.file.size === 0) {
      throw new Error('Selected file is empty.');
    }
    formData.append('file', asset.file, filename);
    return { formData, filename, mimeType };
  }

  const localFile = new File(asset.uri);
  if (typeof localFile.size === 'number' && localFile.size > MAX_SPREADSHEET_UPLOAD_BYTES) {
    throw new Error('Selected file exceeds the 10 MB size limit.');
  }

  const fileBytes = await localFile.bytes();
  if (!fileBytes || fileBytes.byteLength === 0) {
    throw new Error('Selected file is empty.');
  }
  if (fileBytes.byteLength > MAX_SPREADSHEET_UPLOAD_BYTES) {
    throw new Error('Selected file exceeds the 10 MB size limit.');
  }

  // Expo Winter fetch convertFormDataAsync reads `.name`, `.type`, and `await entry.bytes()`.
  const expoFormPart = {
    name: filename,
    type: mimeType,
    bytes: async () => fileBytes,
  };
  formData.append('file', expoFormPart as unknown as Blob);

  return { formData, filename, mimeType };
}

export async function downloadBackendFileToCache(params: {
  path: string;
  queryParams?: Record<string, string | number | boolean | undefined>;
  filename: string;
  headers?: Record<string, string>;
}): Promise<string> {
  const url = buildApiUrl(params.path, params.queryParams);
  const destFile = new File(Paths.cache, params.filename);
  const downloaded = await File.downloadFileAsync(url, destFile, {
    headers: params.headers ?? getAuthHeaders(),
    idempotent: true,
  });
  return downloaded.uri;
}

export async function downloadAndShareBackendFile(params: {
  path: string;
  queryParams?: Record<string, string | number | boolean | undefined>;
  filename: string;
  mimeType: string;
  dialogTitle?: string;
  headers?: Record<string, string>;
}): Promise<string> {
  const url = buildApiUrl(params.path, params.queryParams);
  if (Platform.OS === 'web') {
    const response = await fetch(url, {
      headers: params.headers ?? getAuthHeaders(),
    });
    if (!response.ok) {
      throw new Error(`Download failed (${response.status})`);
    }
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = params.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    return url;
  }

  const localUri = await downloadBackendFileToCache({
    path: params.path,
    queryParams: params.queryParams,
    filename: params.filename,
    headers: params.headers,
  });

  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(localUri, {
      mimeType: params.mimeType,
      dialogTitle: params.dialogTitle ?? params.filename,
    });
  }

  return localUri;
}

export async function saveTextAndShareFile(params: {
  content: string;
  filename: string;
  mimeType: string;
  dialogTitle?: string;
}): Promise<string> {
  if (Platform.OS === 'web') {
    const blob = new Blob([params.content], { type: params.mimeType });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = params.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    return params.filename;
  }

  const destFile = new File(Paths.cache, params.filename);
  if (!destFile.exists) {
    destFile.create({ intermediates: true, overwrite: true });
  }
  await destFile.write(params.content);
  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(destFile.uri, {
      mimeType: params.mimeType,
      dialogTitle: params.dialogTitle ?? params.filename,
    });
  }
  return destFile.uri;
}
