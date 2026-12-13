-- CreateEnum
CREATE TYPE "StudentType" AS ENUM ('HOSTELLER', 'TRAVELLING');

-- AlterTable
ALTER TABLE "students" ADD COLUMN "studentType" "StudentType";

-- CreateIndex
CREATE INDEX "students_studentType_idx" ON "students"("studentType");
