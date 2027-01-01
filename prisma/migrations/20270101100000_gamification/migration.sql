-- Points, badges, levels and leaderboard (Deeksha gamification).
CREATE TABLE "GamificationSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "config" JSONB NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GamificationSettings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LearnerActiveDay" (
    "employeeId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    CONSTRAINT "LearnerActiveDay_pkey" PRIMARY KEY ("employeeId","day")
);

CREATE TABLE "CertificateAward" (
    "enrollmentId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "earned" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CertificateAward_pkey" PRIMARY KEY ("enrollmentId")
);
CREATE INDEX "CertificateAward_employeeId_earned_idx" ON "CertificateAward"("employeeId", "earned");

CREATE TABLE "AchievementSeen" (
    "employeeId" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "level" INTEGER NOT NULL DEFAULT 1,
    "badgeKeys" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AchievementSeen_pkey" PRIMARY KEY ("employeeId")
);

ALTER TABLE "LearnerActiveDay" ADD CONSTRAINT "LearnerActiveDay_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CertificateAward" ADD CONSTRAINT "CertificateAward_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AchievementSeen" ADD CONSTRAINT "AchievementSeen_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
