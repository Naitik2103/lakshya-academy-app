-- AlterEnum
ALTER TYPE "PaymentRecordStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

-- CreateEnum
CREATE TYPE "PaymentLinkStatus" AS ENUM ('ACTIVE', 'USED', 'EXPIRED', 'REVOKED');

-- AlterTable
ALTER TABLE "payment_transactions"
  ADD COLUMN IF NOT EXISTS "initiatedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "verificationSource" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE IF NOT EXISTS "payment_links" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "feeAssignmentId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "suggestedAmount" DECIMAL(12,2),
    "allowPartial" BOOLEAN NOT NULL DEFAULT true,
    "status" "PaymentLinkStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "otpHash" TEXT,
    "otpExpiresAt" TIMESTAMP(3),
    "otpAttempts" INTEGER NOT NULL DEFAULT 0,
    "otpVerifiedAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "payment_links_tokenHash_key" ON "payment_links"("tokenHash");
CREATE INDEX IF NOT EXISTS "payment_links_studentId_idx" ON "payment_links"("studentId");
CREATE INDEX IF NOT EXISTS "payment_links_status_idx" ON "payment_links"("status");

-- AddForeignKey
ALTER TABLE "payment_transactions"
  ADD CONSTRAINT "payment_transactions_initiatedByUserId_fkey"
  FOREIGN KEY ("initiatedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_links"
  ADD CONSTRAINT "payment_links_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_links"
  ADD CONSTRAINT "payment_links_feeAssignmentId_fkey"
  FOREIGN KEY ("feeAssignmentId") REFERENCES "student_fee_assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_links"
  ADD CONSTRAINT "payment_links_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_links"
  ADD CONSTRAINT "payment_links_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
