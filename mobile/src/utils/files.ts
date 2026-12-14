import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { buildApiUrl, getAuthHeaders } from '@/api/client';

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
