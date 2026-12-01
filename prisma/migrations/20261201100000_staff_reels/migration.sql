-- Staff reels: short videos any employee can upload, approved and rated by an administrator, liked (never disliked or commented on), earning Prerna Stars.
CREATE TYPE "StaffReelStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "StaffReel" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "caption" TEXT,
    "storedKey" TEXT,
    "sizeBytes" INTEGER NOT NULL,
    "durationSeconds" DOUBLE PRECISION NOT NULL,
    "uploadMonth" TEXT NOT NULL,
    "status" "StaffReelStatus" NOT NULL DEFAULT 'PENDING',
    "rating" INTEGER,
    "rejectionReason" TEXT,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "removedByUserId" TEXT,
    "likeCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StaffReel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StaffReelLike" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffReelLike_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StaffReelGrant" (
    "id" TEXT NOT NULL,
    "reelId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "milestone" INTEGER NOT NULL DEFAULT 0,
    "stars" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffReelGrant_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StaffReel_status_rating_approvedAt_idx" ON "StaffReel"("status", "rating", "approvedAt");
CREATE INDEX "StaffReel_employeeId_uploadMonth_idx" ON "StaffReel"("employeeId", "uploadMonth");
CREATE UNIQUE INDEX "StaffReelLike_reelId_employeeId_key" ON "StaffReelLike"("reelId", "employeeId");
CREATE INDEX "StaffReelLike_employeeId_idx" ON "StaffReelLike"("employeeId");
CREATE UNIQUE INDEX "StaffReelGrant_reelId_kind_milestone_key" ON "StaffReelGrant"("reelId", "kind", "milestone");
CREATE INDEX "StaffReelGrant_status_nextAttemptAt_idx" ON "StaffReelGrant"("status", "nextAttemptAt");

ALTER TABLE "StaffReel" ADD CONSTRAINT "StaffReel_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffReelLike" ADD CONSTRAINT "StaffReelLike_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "StaffReel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffReelLike" ADD CONSTRAINT "StaffReelLike_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffReelGrant" ADD CONSTRAINT "StaffReelGrant_reelId_fkey" FOREIGN KEY ("reelId") REFERENCES "StaffReel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
