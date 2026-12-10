import Constants from 'expo-constants';
import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';

interface Msg91WidgetApi {
  initializeWidget(widgetId: string, tokenAuth: string): Promise<void>;
  sendOTP(body: { identifier: string }): Promise<Record<string, unknown> | undefined>;
  retryOTP(body: { reqId: string; retryChannel?: number }): Promise<Record<string, unknown> | undefined>;
  verifyOTP(body: { reqId: string; otp: string }): Promise<Record<string, unknown> | undefined>;
}

interface Msg91SdkModule {
  OTPWidget: Msg91WidgetApi;
}

export type OtpChannel = 'email' | 'mobile';

export interface FormattedMsg91Target {
  channel: OtpChannel;
  msg91Identifier: string;
  displayTarget: string;
}

export interface SendOtpResult {
  status: 'sent' | 'verified';
  reqId?: string;
  accessToken?: string;
}

export class Msg91ClientError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'Msg91ClientError';
    this.code = code;
  }
}

let initializedSignature: string | null = null;

function isExpoGoRuntime(): boolean {
  return Constants.appOwnership === 'expo';
}

function hasNativeMsg91Module(): boolean {
  if (Platform.OS === 'web') return false;
  if (isExpoGoRuntime()) return false;
  return Boolean(
    (NativeModules as Record<string, unknown>).BiometricAuth ||
      TurboModuleRegistry.get('BiometricAuth') ||
      (NativeModules as Record<string, unknown>).RawFetch ||
      TurboModuleRegistry.get('RawFetch')
  );
}

function loadMsg91Sdk(): Msg91SdkModule {
  if (Platform.OS === 'web') {
    throw new Msg91ClientError(
      'UNSUPPORTED_PLATFORM',
      'Mobile/Email OTP reset is only supported on Android and iOS builds.'
    );
  }

  if (isExpoGoRuntime() || !hasNativeMsg91Module()) {
    throw new Msg91ClientError(
      'NATIVE_BUILD_REQUIRED',
      'MSG91 OTP verification requires an EAS development build or standalone APK, not standard Expo Go.'
    );
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@msg91comm/sendotp-react-native') as Msg91SdkModule;
  } catch {
    throw new Msg91ClientError(
      'SDK_LOAD_FAILED',
      'Unable to initialize OTP verification module in this build.'
    );
  }
}

function getWidgetCredentials(): { widgetId: string; tokenAuth: string } {
  const widgetId = process.env.EXPO_PUBLIC_MSG91_WIDGET_ID?.trim() || '';
  const tokenAuth = process.env.EXPO_PUBLIC_MSG91_TOKEN_AUTH?.trim() || '';

  if (!widgetId || !tokenAuth) {
    throw new Msg91ClientError(
      'NOT_CONFIGURED',
      'OTP verification is not configured in this build. Contact the academy administrator.'
    );
  }

  return { widgetId, tokenAuth };
}

async function ensureWidgetInitialized(): Promise<Msg91WidgetApi> {
  const { widgetId, tokenAuth } = getWidgetCredentials();
  const sdk = loadMsg91Sdk();
  const signature = `${widgetId}:${tokenAuth}`;

  if (initializedSignature !== signature) {
    await sdk.OTPWidget.initializeWidget(widgetId, tokenAuth);
    initializedSignature = signature;
  }

  return sdk.OTPWidget;
}

export function isMsg91OtpAvailable(): boolean {
  return Boolean(
    process.env.EXPO_PUBLIC_MSG91_WIDGET_ID?.trim() &&
      process.env.EXPO_PUBLIC_MSG91_TOKEN_AUTH?.trim() &&
      hasNativeMsg91Module()
  );
}

export function formatTargetForMsg91(rawIdentifier: string): FormattedMsg91Target {
  const trimmed = rawIdentifier.trim();
  if (!trimmed || trimmed.length < 3) {
    throw new Msg91ClientError('INVALID_IDENTIFIER', 'Enter your registered email or mobile number.');
  }

  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Msg91ClientError('INVALID_IDENTIFIER', 'Enter a valid registered email address.');
    }
    return {
      channel: 'email',
      msg91Identifier: email,
      displayTarget: email,
    };
  }

  const digits = trimmed.replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 15) {
    throw new Msg91ClientError(
      'INVALID_IDENTIFIER',
      'Enter a valid registered 10-digit mobile number or email.'
    );
  }

  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    const msg91Identifier = `91${digits}`;
    return {
      channel: 'mobile',
      msg91Identifier,
      displayTarget: `+91 ${digits}`,
    };
  }

  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    const local = digits.slice(1);
    return {
      channel: 'mobile',
      msg91Identifier: `91${local}`,
      displayTarget: `+91 ${local}`,
    };
  }

  return {
    channel: 'mobile',
    msg91Identifier: digits,
    displayTarget: `+${digits}`,
  };
}

function mapMsg91ErrorMessage(rawMessage: unknown, fallback: string): string {
  if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
    return fallback;
  }
  const msg = rawMessage.trim();
  const lower = msg.toLowerCase();

  if (lower.includes('expired') || lower.includes('reqid')) {
    return 'OTP session expired. Please tap Resend OTP to get a fresh code.';
  }
  if (lower.includes('invalid otp') || lower.includes('otp not match') || lower.includes('wrong otp')) {
    return 'Invalid OTP entered. Please check the code and try again.';
  }
  if (lower.includes('limit') || lower.includes('too many') || lower.includes('blocked')) {
    return 'Too many OTP attempts. Please wait a few minutes before trying again.';
  }
  if (lower.includes('network') || lower.includes('timeout') || lower.includes('fetch')) {
    return 'Network error while reaching OTP service. Check your internet connection and retry.';
  }
  return msg;
}

export async function sendMsg91Otp(rawIdentifier: string): Promise<SendOtpResult> {
  const target = formatTargetForMsg91(rawIdentifier);
  const widget = await ensureWidgetInitialized();

  try {
    const response = (await widget.sendOTP({
      identifier: target.msg91Identifier,
    })) as Record<string, unknown> | undefined;

    if (!response || response.type !== 'success') {
      throw new Msg91ClientError(
        'SEND_FAILED',
        mapMsg91ErrorMessage(response?.message, 'Unable to send OTP. Please try again.')
      );
    }

    const directToken =
      typeof response['access-token'] === 'string' && response['access-token'].trim()
        ? response['access-token'].trim()
        : null;

    if (response.invisibleVerified === true || directToken) {
      const token =
        directToken ||
        (typeof response.message === 'string' ? response.message.trim() : '');
      if (!token) {
        throw new Msg91ClientError('SEND_FAILED', 'Verification token missing. Please try again.');
      }
      return {
        status: 'verified',
        reqId: typeof response.message === 'string' ? response.message : undefined,
        accessToken: token,
      };
    }

    const reqId = typeof response.message === 'string' ? response.message.trim() : '';
    if (!reqId) {
      throw new Msg91ClientError('SEND_FAILED', 'Unable to start OTP session. Please try again.');
    }

    return {
      status: 'sent',
      reqId,
    };
  } catch (err) {
    if (err instanceof Msg91ClientError) throw err;
    throw new Msg91ClientError(
      'SEND_NETWORK_ERROR',
      mapMsg91ErrorMessage(err instanceof Error ? err.message : undefined, 'Unable to send OTP right now.')
    );
  }
}

export async function retryMsg91Otp(
  reqId: string,
  channel?: OtpChannel
): Promise<{ reqId: string }> {
  if (!reqId.trim()) {
    throw new Msg91ClientError(
      'SESSION_EXPIRED',
      'OTP session expired. Please request a new verification code.'
    );
  }

  const widget = await ensureWidgetInitialized();
  const payload: { reqId: string; retryChannel?: number } = { reqId: reqId.trim() };
  if (channel) {
    payload.retryChannel = channel === 'email' ? 3 : 11;
  }

  try {
    const response = (await widget.retryOTP(payload)) as Record<string, unknown> | undefined;

    if (!response || response.type !== 'success') {
      throw new Msg91ClientError(
        'RETRY_FAILED',
        mapMsg91ErrorMessage(response?.message, 'Unable to resend OTP. Please try again.')
      );
    }

    const nextReqId =
      typeof response.message === 'string' && response.message.trim()
        ? response.message.trim()
        : reqId.trim();

    return { reqId: nextReqId };
  } catch (err) {
    if (err instanceof Msg91ClientError) throw err;
    throw new Msg91ClientError(
      'RETRY_NETWORK_ERROR',
      mapMsg91ErrorMessage(err instanceof Error ? err.message : undefined, 'Network error while resending OTP.')
    );
  }
}

export async function verifyMsg91Otp(
  reqId: string,
  otp: string
): Promise<{ accessToken: string }> {
  if (!reqId.trim()) {
    throw new Msg91ClientError(
      'SESSION_EXPIRED',
      'OTP session expired. Please request a new verification code.'
    );
  }

  const cleanOtp = otp.trim();
  if (!/^\d{4,8}$/.test(cleanOtp)) {
    throw new Msg91ClientError('INVALID_OTP_FORMAT', 'Enter the numeric verification code sent to you.');
  }

  const widget = await ensureWidgetInitialized();

  try {
    const response = (await widget.verifyOTP({
      reqId: reqId.trim(),
      otp: cleanOtp,
    })) as Record<string, unknown> | undefined;

    if (!response || response.type !== 'success') {
      throw new Msg91ClientError(
        'VERIFY_FAILED',
        mapMsg91ErrorMessage(response?.message, 'Invalid or expired OTP. Please try again.')
      );
    }

    const accessToken =
      (typeof response['access-token'] === 'string' && response['access-token'].trim()) ||
      (typeof response.message === 'string' && response.message.trim()) ||
      '';

    if (!accessToken) {
      throw new Msg91ClientError('VERIFY_FAILED', 'Verification did not return a valid token.');
    }

    return { accessToken };
  } catch (err) {
    if (err instanceof Msg91ClientError) throw err;
    throw new Msg91ClientError(
      'VERIFY_NETWORK_ERROR',
      mapMsg91ErrorMessage(err instanceof Error ? err.message : undefined, 'Unable to verify OTP right now.')
    );
  }
}
