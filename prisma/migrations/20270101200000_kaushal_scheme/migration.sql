-- Kaushal scheme: master fields on Employee, starting colours, Super Admin add/remove, settings.
ALTER TABLE "Employee" ADD COLUMN "dateOfJoining" DATE;
ALTER TABLE "Employee" ADD COLUMN "plantCode" TEXT;
ALTER TABLE "Employee" ADD COLUMN "masterRole" TEXT;
ALTER TABLE "Employee" ADD COLUMN "rollType" TEXT;

CREATE TABLE "KaushalBaseline" (
    "employeeId" TEXT NOT NULL,
    "function" TEXT NOT NULL,
    "colour" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedById" TEXT,
    CONSTRAINT "KaushalBaseline_pkey" PRIMARY KEY ("employeeId","function")
);

CREATE TABLE "KaushalOverride" (
    "employeeId" TEXT NOT NULL,
    "included" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "changedById" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KaushalOverride_pkey" PRIMARY KEY ("employeeId")
);

CREATE TABLE "KaushalSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "companies" JSONB NOT NULL,
    "automationOn" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "KaushalSettings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "KaushalBaseline" ADD CONSTRAINT "KaushalBaseline_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KaushalOverride" ADD CONSTRAINT "KaushalOverride_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
