-- CreateTable
CREATE TABLE "ReportCycle" (
    "id" TEXT NOT NULL,
    "track" TEXT NOT NULL,
    "periodLabel" TEXT NOT NULL,
    "submitBy" TIMESTAMP(3) NOT NULL,
    "reviewBy" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'collecting',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evalStartedAt" TIMESTAMP(3),
    "evalHeartbeatAt" TIMESTAMP(3),
    "evaluatedAt" TIMESTAMP(3),
    "traineesRemindedAt" TIMESTAMP(3),
    "supervisorsRemindedAt" TIMESTAMP(3),
    "legacyId" INTEGER,

    CONSTRAINT "ReportCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportAssignment" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "traineeCode" TEXT NOT NULL,
    "traineeName" TEXT NOT NULL,
    "traineeEmail" TEXT NOT NULL,
    "traineeLocation" TEXT,
    "traineeDesignation" TEXT,
    "personId" TEXT,
    "supervisorCode" TEXT NOT NULL,
    "supervisorName" TEXT NOT NULL,
    "supervisorEmail" TEXT NOT NULL,
    "hrSpocCode" TEXT,
    "hrSpocName" TEXT,
    "hrSpocEmail" TEXT,
    "reopenUntil" TIMESTAMP(3),
    "invitedAt" TIMESTAMP(3),
    "inviteError" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "fileSize" INTEGER,
    "fileData" BYTEA,
    "submittedAt" TIMESTAMP(3),
    "submittedBy" TEXT,
    "reportText" TEXT,
    "textSource" TEXT,
    "evalStatus" TEXT NOT NULL DEFAULT 'pending',
    "evalError" TEXT,
    "evalStartedAt" TIMESTAMP(3),
    "evaluatedAt" TIMESTAMP(3),
    "aiResult" JSONB,
    "aiPercent" DOUBLE PRECISION,
    "aiPoints" DOUBLE PRECISION,
    "flags" JSONB NOT NULL DEFAULT '[]',
    "flagsCheckedAt" TIMESTAMP(3),
    "supervisorRating" INTEGER,
    "supervisorComments" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "resultsSentAt" TIMESTAMP(3),
    "resultsError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportSupervisor" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "supervisorCode" TEXT NOT NULL,
    "supervisorName" TEXT NOT NULL,
    "supervisorEmail" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "notifyError" TEXT,
    "remindedAt" TIMESTAMP(3),

    CONSTRAINT "ReportSupervisor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportOverlapJudgement" (
    "subjectId" TEXT NOT NULL,
    "otherId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "explanation" TEXT,
    "judgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportOverlapJudgement_pkey" PRIMARY KEY ("subjectId","otherId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReportCycle_legacyId_key" ON "ReportCycle"("legacyId");

-- CreateIndex
CREATE INDEX "ReportCycle_track_createdAt_idx" ON "ReportCycle"("track", "createdAt");

-- CreateIndex
CREATE INDEX "ReportCycle_status_idx" ON "ReportCycle"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReportAssignment_token_key" ON "ReportAssignment"("token");

-- CreateIndex
CREATE INDEX "ReportAssignment_traineeCode_idx" ON "ReportAssignment"("traineeCode");

-- CreateIndex
CREATE INDEX "ReportAssignment_cycleId_supervisorCode_idx" ON "ReportAssignment"("cycleId", "supervisorCode");

-- CreateIndex
CREATE UNIQUE INDEX "ReportAssignment_cycleId_traineeCode_key" ON "ReportAssignment"("cycleId", "traineeCode");

-- CreateIndex
CREATE UNIQUE INDEX "ReportSupervisor_token_key" ON "ReportSupervisor"("token");

-- CreateIndex
CREATE UNIQUE INDEX "ReportSupervisor_cycleId_supervisorCode_key" ON "ReportSupervisor"("cycleId", "supervisorCode");

-- CreateIndex
CREATE INDEX "ReportOverlapJudgement_otherId_idx" ON "ReportOverlapJudgement"("otherId");

-- AddForeignKey
ALTER TABLE "ReportAssignment" ADD CONSTRAINT "ReportAssignment_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "ReportCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSupervisor" ADD CONSTRAINT "ReportSupervisor_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "ReportCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportOverlapJudgement" ADD CONSTRAINT "ReportOverlapJudgement_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "ReportAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportOverlapJudgement" ADD CONSTRAINT "ReportOverlapJudgement_otherId_fkey" FOREIGN KEY ("otherId") REFERENCES "ReportAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

