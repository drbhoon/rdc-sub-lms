-- CreateEnum
CREATE TYPE "KaushalAttemptStatus" AS ENUM ('SET_A', 'SET_B', 'SUBMITTED');

-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "kaushalType" TEXT;

-- AlterTable
ALTER TABLE "Enrollment" ADD COLUMN     "kaushalAttemptsAllowed" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "KaushalQuestion" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "srNo" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "optionA" TEXT NOT NULL,
    "optionB" TEXT NOT NULL,
    "optionC" TEXT NOT NULL,
    "optionD" TEXT NOT NULL,
    "correctOption" TEXT NOT NULL,
    "timeSeconds" INTEGER NOT NULL DEFAULT 30,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KaushalQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KaushalAttempt" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "employeeId" TEXT,
    "courseId" TEXT,
    "enrollmentId" TEXT,
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "status" "KaushalAttemptStatus" NOT NULL DEFAULT 'SET_A',
    "candidateName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "qualification" TEXT,
    "legacyCode" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "setAQuestions" JSONB,
    "setADraft" JSONB,
    "setADraftSavedAt" TIMESTAMP(3),
    "setAResult" JSONB,
    "setASubmittedAt" TIMESTAMP(3),
    "setBQuestions" JSONB,
    "setBStartedAt" TIMESTAMP(3),
    "setBDraft" JSONB,
    "setBDraftSavedAt" TIMESTAMP(3),
    "setBAnswers" JSONB,
    "submittedAt" TIMESTAMP(3),
    "evalStatus" TEXT,
    "evalError" TEXT,
    "evalStartedAt" TIMESTAMP(3),
    "evaluatedAt" TIMESTAMP(3),
    "evaluation" JSONB,

    CONSTRAINT "KaushalAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KaushalQuestion_type_idx" ON "KaushalQuestion"("type");

-- CreateIndex
CREATE UNIQUE INDEX "KaushalAttempt_legacyCode_key" ON "KaushalAttempt"("legacyCode");

-- CreateIndex
CREATE INDEX "KaushalAttempt_type_startedAt_idx" ON "KaushalAttempt"("type", "startedAt");

-- CreateIndex
CREATE INDEX "KaushalAttempt_employeeId_idx" ON "KaushalAttempt"("employeeId");

-- CreateIndex
CREATE INDEX "KaushalAttempt_status_idx" ON "KaushalAttempt"("status");

-- CreateIndex
CREATE INDEX "KaushalAttempt_evalStatus_idx" ON "KaushalAttempt"("evalStatus");

-- CreateIndex
CREATE UNIQUE INDEX "KaushalAttempt_enrollmentId_attemptNumber_key" ON "KaushalAttempt"("enrollmentId", "attemptNumber");

-- AddForeignKey
ALTER TABLE "KaushalAttempt" ADD CONSTRAINT "KaushalAttempt_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KaushalAttempt" ADD CONSTRAINT "KaushalAttempt_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KaushalAttempt" ADD CONSTRAINT "KaushalAttempt_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

