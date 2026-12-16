-- Additive, non-destructive migration creating student_batch_enrollments
-- and linking fee assignments, payments, and receipts to individual batch enrollments.
-- Preserves all existing students, permanent studentCodes, roll numbers, batches, fees, payments, receipts, and archive metadata.

-- 1. Create student_batch_enrollments table
CREATE TABLE IF NOT EXISTS "student_batch_enrollments" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "academicYearId" TEXT,
    "courseId" TEXT,
    "classId" TEXT,
    "rollNumber" TEXT,
    "studentReferenceSnapshot" TEXT,
    "admissionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totalCourseFees" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "feeFrequency" "FeeFrequency" NOT NULL DEFAULT 'QUARTERLY',
    "status" "StudentStatus" NOT NULL DEFAULT 'ACTIVE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "promotedFromEnrollmentId" TEXT,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "archiveSource" "ArchiveSource",
    "archiveReason" TEXT,
    "archivedByUserId" TEXT,
    "archivedByBranchId" TEXT,
    "archivedByBatchId" TEXT,
    "preArchiveStatus" "StudentStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_batch_enrollments_pkey" PRIMARY KEY ("id")
);

-- 2. Unique constraints & indexes for student_batch_enrollments
CREATE UNIQUE INDEX IF NOT EXISTS "student_batch_enrollments_studentId_batchId_key"
    ON "student_batch_enrollments"("studentId", "batchId");
CREATE UNIQUE INDEX IF NOT EXISTS "student_batch_enrollments_branchId_batchId_rollNumber_key"
    ON "student_batch_enrollments"("branchId", "batchId", "rollNumber");
CREATE INDEX IF NOT EXISTS "student_batch_enrollments_studentId_idx"
    ON "student_batch_enrollments"("studentId");
CREATE INDEX IF NOT EXISTS "student_batch_enrollments_batchId_idx"
    ON "student_batch_enrollments"("batchId");
CREATE INDEX IF NOT EXISTS "student_batch_enrollments_branchId_idx"
    ON "student_batch_enrollments"("branchId");
CREATE INDEX IF NOT EXISTS "student_batch_enrollments_status_idx"
    ON "student_batch_enrollments"("status");
CREATE INDEX IF NOT EXISTS "student_batch_enrollments_isArchived_idx"
    ON "student_batch_enrollments"("isArchived");
CREATE INDEX IF NOT EXISTS "student_batch_enrollments_rollNumber_idx"
    ON "student_batch_enrollments"("rollNumber");

-- 3. Foreign keys for student_batch_enrollments
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_academicYearId_fkey"
    FOREIGN KEY ("academicYearId") REFERENCES "academic_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_courseId_fkey"
    FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_classId_fkey"
    FOREIGN KEY ("classId") REFERENCES "classes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "student_batch_enrollments"
    ADD CONSTRAINT "student_batch_enrollments_promotedFromEnrollmentId_fkey"
    FOREIGN KEY ("promotedFromEnrollmentId") REFERENCES "student_batch_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Add nullable enrollment columns & receipt snapshots to financial tables
ALTER TABLE "student_fee_assignments"
    ADD COLUMN IF NOT EXISTS "enrollmentId" TEXT;
ALTER TABLE "fee_payments"
    ADD COLUMN IF NOT EXISTS "enrollmentId" TEXT;
ALTER TABLE "receipts"
    ADD COLUMN IF NOT EXISTS "enrollmentId" TEXT,
    ADD COLUMN IF NOT EXISTS "rollNumberSnapshot" TEXT,
    ADD COLUMN IF NOT EXISTS "studentReferenceSnapshot" TEXT;

CREATE INDEX IF NOT EXISTS "student_fee_assignments_enrollmentId_idx"
    ON "student_fee_assignments"("enrollmentId");
CREATE INDEX IF NOT EXISTS "fee_payments_enrollmentId_idx"
    ON "fee_payments"("enrollmentId");
CREATE INDEX IF NOT EXISTS "receipts_enrollmentId_idx"
    ON "receipts"("enrollmentId");

ALTER TABLE "student_fee_assignments"
    ADD CONSTRAINT "student_fee_assignments_enrollmentId_fkey"
    FOREIGN KEY ("enrollmentId") REFERENCES "student_batch_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "fee_payments"
    ADD CONSTRAINT "fee_payments_enrollmentId_fkey"
    FOREIGN KEY ("enrollmentId") REFERENCES "student_batch_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "receipts"
    ADD CONSTRAINT "receipts_enrollmentId_fkey"
    FOREIGN KEY ("enrollmentId") REFERENCES "student_batch_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Deterministic 1:1 backfill for all existing students, fee assignments, payments, and receipts
INSERT INTO "student_batch_enrollments" (
    "id",
    "studentId",
    "branchId",
    "batchId",
    "academicYearId",
    "courseId",
    "classId",
    "rollNumber",
    "admissionDate",
    "totalCourseFees",
    "discount",
    "feeFrequency",
    "status",
    "isActive",
    "isPrimary",
    "withdrawnAt",
    "withdrawnReason",
    "isArchived",
    "archivedAt",
    "archiveSource",
    "archiveReason",
    "archivedByUserId",
    "archivedByBranchId",
    "archivedByBatchId",
    "preArchiveStatus",
    "createdAt",
    "updatedAt"
)
SELECT
    'enr_' || s."id",
    s."id",
    s."branchId",
    s."batchId",
    s."academicYearId",
    s."courseId",
    s."classId",
    s."rollNumber",
    s."admissionDate",
    s."totalCourseFees",
    s."discount",
    s."feeFrequency",
    s."status",
    s."isActive",
    true,
    s."withdrawnAt",
    s."withdrawnReason",
    s."isArchived",
    s."archivedAt",
    s."archiveSource",
    s."archiveReason",
    s."archivedByUserId",
    s."archivedByBranchId",
    s."archivedByBatchId",
    s."preArchiveStatus",
    s."createdAt",
    s."updatedAt"
FROM "students" s
ON CONFLICT ("studentId", "batchId") DO NOTHING;

UPDATE "student_fee_assignments" sfa
SET "enrollmentId" = e."id"
FROM "student_batch_enrollments" e
WHERE e."studentId" = sfa."studentId"
  AND sfa."enrollmentId" IS NULL;

UPDATE "fee_payments" fp
SET "enrollmentId" = sfa."enrollmentId"
FROM "student_fee_assignments" sfa
WHERE fp."feeAssignmentId" = sfa."id"
  AND sfa."enrollmentId" IS NOT NULL
  AND fp."enrollmentId" IS NULL;

UPDATE "receipts" r
SET
    "enrollmentId" = fp."enrollmentId",
    "rollNumberSnapshot" = COALESCE(r."rollNumberSnapshot", s."rollNumber")
FROM "fee_payments" fp
JOIN "students" s ON s."id" = fp."studentId"
WHERE r."feePaymentId" = fp."id"
  AND (r."enrollmentId" IS NULL OR r."rollNumberSnapshot" IS NULL);
