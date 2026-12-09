import { Platform } from 'react-native';

const PRODUCTION_API_URL = 'https://lakshya-academy-app.onrender.com';
const defaultLocalUrl = Platform.OS === 'android' ? 'http://10.0.2.2:5000' : 'http://localhost:5000';
const isDevRuntime = typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';
const defaultApiUrl = isDevRuntime ? defaultLocalUrl : PRODUCTION_API_URL;

export const API_BASE_URL = (
  (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname === 'localhost'
    ? 'http://localhost:5000'
    : process.env.EXPO_PUBLIC_API_URL?.trim()) ||
  defaultApiUrl
).replace(/\/+$/, '');

let authTokenGetter: () => string | null = () => null;
let unauthorizedHandler: () => void = () => {};

export function registerApiAuthHooks(
  getToken: () => string | null,
  onUnauthorized: () => void
) {
  authTokenGetter = getToken;
  unauthorizedHandler = onUnauthorized;
}

export class ApiError extends Error {
  status: number;
  details?: { path: string; message: string }[];

  constructor(status: number, message: string, details?: { path: string; message: string }[]) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function buildApiUrl(path: string, params?: Record<string, string | number | boolean | undefined>) {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${API_BASE_URL}${normalized}`);
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== null) {
        url.searchParams.set(key, String(value));
      }
    });
  }
  return url.toString();
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & {
    params?: Record<string, string | number | boolean | undefined>;
    skipAuth?: boolean;
  } = {}
): Promise<T> {
  const { params, skipAuth, headers, body, ...rest } = options;
  const url = buildApiUrl(path, params);
  const token = skipAuth ? null : authTokenGetter();

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const mergedHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  const response = await fetch(url, {
    ...rest,
    headers: mergedHeaders,
    body,
  });

  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !skipAuth) {
      unauthorizedHandler();
    }
    const msg =
      (json?.error as string | undefined) ||
      (json?.message as string | undefined) ||
      `Request failed (${response.status})`;
    const details = Array.isArray(json?.details)
      ? (json?.details as { path: string; message: string }[])
      : undefined;
    throw new ApiError(response.status, msg, details);
  }

  return (json ?? ({} as T)) as T;
}

export function getAuthHeaders(): Record<string, string> {
  const token = authTokenGetter();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
