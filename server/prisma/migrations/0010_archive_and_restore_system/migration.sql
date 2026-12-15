-- Additive, non-destructive migration for Branch, Batch, and Student Archive & Restore System.
-- Preserves all existing students, branches, batches, fee assignments, payments, receipts, and activity logs.

CREATE TYPE "ArchiveSource" AS ENUM ('MANUAL', 'BRANCH_CASCADE', 'BATCH_CASCADE');

ALTER TABLE "branches"
  ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "archiveReason" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT;

ALTER TABLE "batches"
  ADD COLUMN IF NOT EXISTS "archiveSource" "ArchiveSource",
  ADD COLUMN IF NOT EXISTS "archiveReason" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedByBranchId" TEXT;

ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "archiveSource" "ArchiveSource",
  ADD COLUMN IF NOT EXISTS "archiveReason" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedByBranchId" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedByBatchId" TEXT,
  ADD COLUMN IF NOT EXISTS "preArchiveStatus" "StudentStatus",
  ADD COLUMN IF NOT EXISTS "preArchivePortalActive" BOOLEAN;

CREATE INDEX IF NOT EXISTS "branches_isArchived_idx" ON "branches"("isArchived");
CREATE INDEX IF NOT EXISTS "batches_isArchived_idx" ON "batches"("isArchived");
CREATE INDEX IF NOT EXISTS "students_isArchived_idx" ON "students"("isArchived");
CREATE INDEX IF NOT EXISTS "students_archiveSource_idx" ON "students"("archiveSource");
