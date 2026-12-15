-- Additive, non-destructive schema update for safe student withdrawal & fee assignment closure.
-- Existing student, payment, and receipt records remain completely intact (new columns default to NULL).

ALTER TYPE "FeeStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "withdrawnAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "withdrawnReason" TEXT;
