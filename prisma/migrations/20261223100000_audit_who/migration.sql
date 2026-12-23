-- Who did it, written down at the time: the person or the thing acted on may be deleted later.
ALTER TABLE "AuditLog" ADD COLUMN "actorName" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "actorEmail" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "entityLabel" TEXT;
