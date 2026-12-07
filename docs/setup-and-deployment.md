# Lakshya Academy — Setup, Migration & Deployment Guide

This guide covers everything required to run, migrate, test, and deploy the self-contained **Lakshya Academy** platform (`server/` + `mobile/`).

---

## 1. Project Structure

```text
lakshya_academy_app/
├── mobile/    # Expo + React Native + TypeScript + Expo Router Android/iOS App
├── server/    # Node.js + Express + TypeScript + Prisma + PostgreSQL Backend
└── docs/      # Architecture, roadmap, and deployment documentation
```

---

## 2. Backend (`server/`) Setup & Database Migrations

### 2.1 Environment Variables (`server/.env`)
Copy `server/.env.example` to `server/.env` and configure:

| Variable | Purpose |
|---|---|
| `PORT` | HTTP server port (default `5000`) |
| `NODE_ENV` | `development` or `production` |
| `DATABASE_URL` | Neon PostgreSQL pooled connection string (`?sslmode=require`) |
| `JWT_SECRET` | Strong 64-char random secret (`openssl rand -hex 32`) |
| `JWT_EXPIRES_IN` | Token expiry (default `12h`) |
| `CLIENT_URL` / `CORS_ORIGINS` | Allowed web/admin origins (native mobile apps send no `Origin` header) |
| `GOOGLE_CLIENT_IDS` | Comma-separated Google OAuth Client IDs (Android + Web + iOS) for server-side ID token verification |
| `EXPO_ACCESS_TOKEN` | Optional Expo Push access token |
| `RAZORPAY_MODE` | `test` or `live` |
| `RAZORPAY_KEY_ID` | Razorpay Key ID (`rzp_test_...` or `rzp_live_...`) |
| `RAZORPAY_KEY_SECRET` | **Server-only** Razorpay Key Secret |
| `RAZORPAY_WEBHOOK_SECRET` | **Server-only** Razorpay Webhook Secret |

> **Security Rule:** Never place `DATABASE_URL`, `JWT_SECRET`, `RAZORPAY_KEY_SECRET`, or `RAZORPAY_WEBHOOK_SECRET` inside `mobile/.env` or Expo `EXPO_PUBLIC_*` variables.

### 2.2 Non-Destructive Database Migration
The migration `server/prisma/migrations/0002_mobile_extensions/migration.sql` is **strictly additive** (adds `UserSession`, `CodeSequence`, `DevicePushToken`, `StudentStatus`, `STAFF` role, `REFUNDED` statuses, and optional student/batch/receipt snapshot columns).

To apply safely to an isolated Neon dev branch or database:
```bash
cd server
npm install
npx prisma migrate deploy
npx prisma generate
```
Never run `prisma migrate reset` or `prisma db push --force-reset` against production data.

### 2.3 Run Backend Locally
```bash
cd server
npm run dev       # Development server (http://localhost:5000)
npm run build     # Prisma generate + TypeScript compile
npm test          # Vitest test suite (core.test.ts + api.test.ts)
```

---

## 3. Mobile App (`mobile/`) Setup

### 3.1 Environment Variables (`mobile/.env`)
Copy `mobile/.env.example` to `mobile/.env`:
```env
# Android Emulator -> http://10.0.2.2:5000
# Physical Android phone on same Wi-Fi -> http://<LAN_IP>:5000
# Production -> https://<your-api-domain>
EXPO_PUBLIC_API_URL=http://10.0.2.2:5000

# Optional Google OAuth Client IDs (only public client IDs)
EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=
EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=
```

### 3.2 Run Locally
```bash
cd mobile
npm install
npx expo start
```
> **Note on Native Modules (`react-native-razorpay`, `expo-notifications`):** Expo Go does not include custom native Razorpay binaries. Use an EAS development build (`eas build --platform android --profile development`) to test live Razorpay SDK checkout on an Android device.

---

## 4. Razorpay Webhook & Live Cutover Checklist
1. In **Razorpay Dashboard -> Settings -> Webhooks**, register:
   - **URL:** `https://<your-server-domain>/api/payments/razorpay/webhook`
   - **Active Events:** `payment.captured`, `payment.failed`, `refund.processed`
   - **Secret:** Same value as `RAZORPAY_WEBHOOK_SECRET` in `server/.env`.
2. Switch `RAZORPAY_MODE=live` with live `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` on the backend only.

---

## 5. Android Build with Expo EAS Build
`mobile/app.json` (`package: com.lakshyaacademy.app`) and `mobile/eas.json` are pre-configured for Android-first builds:

```bash
cd mobile
npx eas-cli@latest login
npx eas-cli@latest build:configure

# Internal testing APK (direct install on Android devices)
npx eas-cli@latest build --platform android --profile preview

# Play Store production App Bundle (.aab)
npx eas-cli@latest build --platform android --profile production
```
