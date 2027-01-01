-- Kaushal automation: proctor stop on attempts, last run on settings, Kaushal mail log.
ALTER TABLE "KaushalAttempt" ADD COLUMN "proctorStoppedAt" TIMESTAMP(3);
ALTER TABLE "KaushalAttempt" ADD COLUMN "proctorStopReason" TEXT;
ALTER TABLE "KaushalSettings" ADD COLUMN "lastRunAt" TIMESTAMP(3);
ALTER TABLE "KaushalSettings" ADD COLUMN "lastRunSummary" JSONB;

CREATE TABLE "KaushalMailLog" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "week" TEXT,
    "courseId" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KaushalMailLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "KaushalMailLog_employeeId_kind_idx" ON "KaushalMailLog"("employeeId", "kind");
CREATE INDEX "KaushalMailLog_kind_week_idx" ON "KaushalMailLog"("kind", "week");
ALTER TABLE "KaushalMailLog" ADD CONSTRAINT "KaushalMailLog_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
