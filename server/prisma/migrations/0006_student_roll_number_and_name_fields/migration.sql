-- AlterTable
ALTER TABLE "students"
ADD COLUMN "rollNumber" TEXT,
ADD COLUMN "firstName" TEXT,
ADD COLUMN "surname" TEXT;

-- CreateIndex
CREATE INDEX "students_rollNumber_idx" ON "students"("rollNumber");

-- CreateIndex
CREATE UNIQUE INDEX "students_branchId_academicYearId_batchId_rollNumber_key"
ON "students"("branchId", "academicYearId", "batchId", "rollNumber");
