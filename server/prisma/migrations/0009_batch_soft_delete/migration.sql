-- Additive, non-destructive schema update for safe Batch soft deletion and undo restoration.
-- Existing batches remain active/preserved with deletedAt = NULL; no student, payment, or receipt records are deleted.

ALTER TABLE "batches"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "batches_deletedAt_idx" ON "batches"("deletedAt");
