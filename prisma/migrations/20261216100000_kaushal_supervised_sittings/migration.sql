-- CreateTable
CREATE TABLE "KaushalSitting" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "supervisorId" TEXT NOT NULL,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "venue" TEXT,
    "releasedAt" TIMESTAMP(3),
    "attemptId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KaushalSitting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KaushalSitting_enrollmentId_idx" ON "KaushalSitting"("enrollmentId");

-- CreateIndex
CREATE INDEX "KaushalSitting_supervisorId_closesAt_idx" ON "KaushalSitting"("supervisorId", "closesAt");

-- AddForeignKey
ALTER TABLE "KaushalSitting" ADD CONSTRAINT "KaushalSitting_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KaushalSitting" ADD CONSTRAINT "KaushalSitting_supervisorId_fkey" FOREIGN KEY ("supervisorId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

