import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { RazorpayOrderResponse } from '@/types/api';

export interface RazorpayNativeCheckoutSuccess {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_signature: string;
}

export interface RazorpayNativeCheckoutSdk {
  open: (options: Record<string, unknown>) => Promise<RazorpayNativeCheckoutSuccess>;
}

/**
 * Dynamically loads react-native-razorpay only when running inside a native build
 * (EAS dev client or preview/production APK), avoiding crashes in Expo Go / Web.
 */
export function loadNativeRazorpayCheckout(): RazorpayNativeCheckoutSdk | null {
  if (Platform.OS === 'web' || Constants.appOwnership === 'expo') {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-razorpay');
    const sdk = (mod?.default ?? mod) as RazorpayNativeCheckoutSdk | null;
    return sdk && typeof sdk.open === 'function' ? sdk : null;
  } catch {
    return null;
  }
}

export type RazorpayMethodChoice = 'UPI' | 'UPI_QR' | 'CARD' | 'NETBANKING';

export function buildRazorpayCheckoutOptions(params: {
  order: RazorpayOrderResponse;
  description: string;
  preferredMethod?: RazorpayMethodChoice;
  themeColor: string;
}): Record<string, unknown> {
  const { order, description, preferredMethod, themeColor } = params;

  const baseOptions: Record<string, unknown> = {
    description,
    currency: order.currency,
    key: order.keyId,
    amount: order.amountPaise,
    name: 'Lakshya Academy',
    order_id: order.orderId,
    prefill: {
      email: order.studentEmail || '',
      contact: order.studentMobile || '',
      name: order.studentName,
    },
    theme: { color: themeColor },
  };

  if (preferredMethod === 'UPI' || preferredMethod === 'UPI_QR') {
    baseOptions.config = {
      display: {
        blocks: {
          upi: {
            name: 'Pay via UPI / QR',
            instruments: [{ method: 'upi' }],
          },
        },
        sequence: ['block.upi'],
        preferences: { show_default_blocks: true },
      },
    };
  } else if (preferredMethod === 'CARD') {
    baseOptions.config = {
      display: {
        blocks: {
          card: {
            name: 'Pay via Card',
            instruments: [{ method: 'card' }],
          },
        },
        sequence: ['block.card'],
        preferences: { show_default_blocks: true },
      },
    };
  } else if (preferredMethod === 'NETBANKING') {
    baseOptions.config = {
      display: {
        blocks: {
          netbanking: {
            name: 'Pay via NetBanking',
            instruments: [{ method: 'netbanking' }],
          },
        },
        sequence: ['block.netbanking'],
        preferences: { show_default_blocks: true },
      },
    };
  }

  return baseOptions;
}
