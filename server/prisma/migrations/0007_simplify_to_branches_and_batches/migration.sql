-- Non-destructive simplification: allow Batches, Students, FeeStructures, and StudentFeeAssignments
-- to operate directly under Branches -> Batches -> Students without requiring Course, Class, or AcademicYear.
-- Existing legacy columns and historical foreign keys remain intact.

ALTER TABLE "batches"
  ALTER COLUMN "courseId" DROP NOT NULL,
  ALTER COLUMN "classId" DROP NOT NULL,
  ALTER COLUMN "academicYearId" DROP NOT NULL;

ALTER TABLE "students"
  ALTER COLUMN "courseId" DROP NOT NULL,
  ALTER COLUMN "classId" DROP NOT NULL,
  ALTER COLUMN "academicYearId" DROP NOT NULL;

ALTER TABLE "fee_structures"
  ALTER COLUMN "academicYearId" DROP NOT NULL;

ALTER TABLE "student_fee_assignments"
  ALTER COLUMN "academicYearId" DROP NOT NULL;

CREATE UNIQUE INDEX "students_branchId_batchId_rollNumber_key" ON "students"("branchId", "batchId", "rollNumber");
