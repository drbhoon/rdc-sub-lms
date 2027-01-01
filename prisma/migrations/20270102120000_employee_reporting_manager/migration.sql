-- The employee master's reporting manager code (ZingHR ReportingManagerCode), so a Plant Manager, their reporting
-- manager and the Business Head above can see the Kaushal members of their plants.
ALTER TABLE "Employee" ADD COLUMN "reportingManagerCode" TEXT;
CREATE INDEX "Employee_reportingManagerCode_idx" ON "Employee"("reportingManagerCode");
