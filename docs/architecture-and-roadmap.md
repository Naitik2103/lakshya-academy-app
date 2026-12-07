# Lakshya Academy — Self-Contained Architecture & Implementation Plan

## 1. Self-Contained Repository Structure

This workspace (`lakshya_academy_app/`) is completely self-contained for client handover, maintenance, and independent deployment. It does **not** depend on or modify the original `lakshya_academy_fees` repository, existing web app, or production database.

```text
lakshya_academy_app/
├── mobile/                  # New React Native + Expo + TypeScript mobile application (Android-first, iOS-ready)
├── server/                  # Independent copy of the Node.js + Express + TypeScript + Prisma backend
└── docs/                    # Architecture, database migration plan, setup, and deployment documentation
```

### Isolation & Database Safety Policy
- All future backend extensions happen **exclusively** inside `lakshya_academy_app/server/`.
- **Zero impact on existing production:** `server/` connects only to a dedicated/isolated Neon PostgreSQL `DATABASE_URL` configured via `server/.env` during development and staging, or a schema-compatible non-destructive migration when explicitly approved for deployment.
- **No destructive database changes:** All proposed Prisma schema extensions are strictly additive (`ADD COLUMN`, `CREATE TABLE`, `ADD VALUE` on enums).

---

## 2. Copied Backend (`server/`) Baseline

- **Stack:** Node.js (ESM), Express `^4.21.2`, TypeScript `^5.7.3`, Prisma ORM `^6.4.1`, PostgreSQL (`Neon`), Zod, `bcryptjs`, `jsonwebtoken`, `pdfkit`, `xlsx`, `razorpay`, `multer`, `helmet`, `cors`, `express-rate-limit`, `vitest` + `supertest`.
- **Existing Database Schema:** 20 relational tables using `Decimal(12, 2)` for all monetary fields (`Role`, `Permission`, `RolePermission`, `Branch`, `User`, `AcademicYear`, `Course`, `AcademicClass`, `Batch`, `Teacher`, `TeacherBatch`, `Student`, `Parent`, `StudentParent`, `FeeStructure`, `StudentFeeAssignment`, `FeePayment`, `PaymentTransaction`, `Receipt`, `Notification`, `ActivityLog`, `AcademySettings`).
- **Existing Reusable Routes:**
  - `/api/health`, `/api/auth/*`, `/api/dashboard/*`, `/api/branches/*`, `/api/academics/*`
  - `/api/students/*`, `/api/teachers/*`, `/api/fees/*`, `/api/payments/*`
  - `/api/receipts/*`, `/api/reports/*`, `/api/notifications/*`, `/api/activity-logs/*`, `/api/settings/*`

### Integration & Environment Audit (Copied Baseline)
| Integration | Baseline Status | Notes |
|---|---|---|
| PostgreSQL + Prisma | Ready | Requires `DATABASE_URL` and `JWT_SECRET` in production (`server/src/config/env.ts`). |
| Email/Mobile Login | Ready | Password login & hashed 6-digit reset tokens exist; production SMTP/SMS delivery for reset codes is not yet configured. |
| Google Sign-In | Missing | Needs `google-auth-library`, `GOOGLE_CLIENT_ID` validation, `User.googleSub`, and `POST /api/auth/google` (pre-authorized accounts only). |
| Razorpay | Partial (Test Fallback) | Order creation, HMAC verification, and `/razorpay/webhook` (`payment.captured`) exist. Live mode requires `RAZORPAY_MODE=live` + real keys. Webhook needs `payment.failed` and `refund.*` handling plus order status recovery endpoint. |
| Push Notifications | Missing | Only in-app `Notification` rows exist; needs `DevicePushToken` model, Expo Push dispatch, and reminder deduplication (`dedupeKey`). |
| PDF Receipts | Partial | `pdfkit` stream exists; needs `amountInWords`, total fee / previously paid summary, dynamic logo support, and `LA/2026-27/0001` atomic numbering. |
| Excel Import/Export | Partial | Basic export and direct import exist; needs sample template endpoint, dry-run validation preview, duplicate detection, row error report `.xlsx`, and filtered report exports. |

---

## 3. Target Backend Extensions (`server/`)

1. **Auth, Sessions & RBAC:**
   - `POST /api/auth/google` (server-side Google ID token verification, pre-existing active accounts only).
   - `POST /api/auth/logout` + session revocation (`UserSession`) and refresh support.
   - Granular permission enforcement middleware checking `RolePermission` and `StaffPermission` flags (`canRegisterStudents`, `canCollectFees`, `canApplyDiscounts`, `canImportExcel`, `canViewReports`, `canManageBatches`, `canIssueReceipts`) plus `RoleType.STAFF`.
2. **Dashboard & Reports:**
   - Extend `GET /api/dashboard/admin` with `totalFeesExpected`, `collectionToday`, `overdueFees`, `batchCollection`, `upcomingInstallments`, `overdueStudents`, and explicit metric/date-range labels.
   - Extend `GET /api/reports/summary` with batch-wise, discount/scholarship, and refund reports + `GET /api/reports/export/pdf`.
3. **Students & Excel:**
   - Support `fatherName`, `motherName`, `alternateMobile`, `StudentStatus` (`ACTIVE | INACTIVE | COMPLETED | LEFT`), optional `initialPayment`, duplicate checks, sorting, and admission date filters.
   - Atomic sequence generation (`CodeSequence`) for `LA-2026-0001` Student IDs and `LA/2026-27/0001` Receipt Numbers.
   - `GET /api/students/import/template`, `POST /api/students/import/preview`, transactional `POST /api/students/import`, and filtered exports.
4. **Batches:**
   - Add `startDate`, `endDate`, `defaultFee`, `isArchived`, `archivedAt`.
   - Add `GET /api/academics/batches/:id` (students + individual fee status + batch financial totals) and `PATCH /api/academics/batches/:id/archive` (safe archival; block deletion when referenced).
5. **Fees, Razorpay & Receipts:**
   - Idempotency keys (`idempotencyKey`) on payment recording and Razorpay settlement.
   - Dedicated `POST /api/payments/refund` with auditable entries (`FeeStatus.REFUNDED`, `PaymentRecordStatus.REFUNDED`).
   - `GET /api/payments/razorpay/order/:orderId/status` + webhook handling for `payment.failed` and `refund.*`.
   - Immutable `Receipt` snapshot extensions (`batchName`, `totalCourseFees`, `previouslyPaid`, `amountInWords`).
6. **Notifications:**
   - `dedupeKey` uniqueness on `Notification` to prevent duplicate reminders.
   - `POST /api/notifications/push-token` and Expo Push delivery for payment, admission, due/overdue, and announcement events.

---

## 4. Mobile App Architecture (`mobile/`)

- **Stack:** Expo (latest stable SDK), React Native, TypeScript, Expo Router, React Native Reanimated, React Hook Form + Zod, TanStack Query, Zustand, Expo SecureStore, Razorpay React Native Checkout, `expo-print`, `expo-sharing`, `expo-file-system`, `expo-document-picker`, `expo-notifications`.
- **Android Config:** Package identifier `com.lakshyaacademy.app`, EAS Build ready, iOS-compatible architecture.
- **Visual Identity (Temporary Editorial Palette):**
  - Primary Navy: `#142B4A`
  - Accent Gold: `#C59B27` (subtle highlights, badges, active indicators)
  - Slate / Secondary Text: `#475569` / `#64748B`
  - Surfaces: `#F8FAFC` background, `#FFFFFF` cards with crisp `#E2E8F0` hairlines
  - Semantic Status: `#0F766E` (Paid), `#B45309` (Partial/Pending), `#B91C1C` (Overdue/Failed)
- **Navigation (5 Primary Tabs, Zero Duplicate Routes):**
  1. **Dashboard** (`(tabs)/index`)
  2. **Students** (`(tabs)/students/index`, `new`, `[id]`)
  3. **Fees** (`(tabs)/fees/index`, `collect`, `payment-status`, `receipts/[id]`)
  4. **Batches** (`(tabs)/batches/index`, `new`, `[id]`)
  5. **More** (`(tabs)/more/index`, `reports/`, `excel/`, `staff/`, `notifications/`, `settings/`)
  - **Auth Stack** (`(auth)/login`, `forgot-password`, `reset-password`)

---

## 5. Implementation Roadmap

- **Phase 1 (Complete):** Cloned `lakshya_academy_fees` to scratch, inspected backend & schema, created self-contained `lakshya_academy_app/{mobile,server,docs}`, copied `server/` independently.
- **Phase 2 (Awaiting Approval):** Install `server/` dependencies, configure local/staging `.env` (untouched prod DB), apply additive Prisma migration + `CodeSequence`, implement missing backend endpoints/RBAC/idempotency, run `vitest` & `tsc`.
- **Phase 3:** Scaffold `mobile/` (Expo + Expo Router + TypeScript + `com.lakshyaacademy.app`), design system tokens, API client, SecureStore auth, and Auth screens.
- **Phase 4:** Implement Dashboard (real APIs + charts), Student Management, and Batch Management.
- **Phase 5:** Implement Fee Management, Fee Adjustments, Manual Collections, Refunds/Corrections, and Payment History.
- **Phase 6:** Integrate Razorpay Checkout, backend signature verification, webhook/status recovery, and retry flows.
- **Phase 7:** Implement Branded PDF Receipts (`LA/2026-27/0001`), preview, print, save, and WhatsApp sharing.
- **Phase 8:** Implement Excel Template Download, Preview/Validation Import Wizard, Error Reports, and Filtered Exports.
- **Phase 9:** Implement Reports, Push/In-App Notifications & Reminders, Staff Management, Audit Logs, and Academy Settings.
- **Phase 10:** Full QA: TypeScript checks, lint, RBAC/security tests, financial reconciliation verification, and UI polish.
- **Phase 11:** EAS Build configuration and production Android `.aab`/`.apk` build + client handover documentation in `docs/`.
