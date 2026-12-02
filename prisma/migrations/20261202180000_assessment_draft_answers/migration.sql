-- Answers are saved while a test is in progress, so a failed submit or a reload cannot lose them.
ALTER TABLE "AssessmentAttempt" ADD COLUMN "draftAnswers" JSONB;
ALTER TABLE "AssessmentAttempt" ADD COLUMN "draftSavedAt" TIMESTAMP(3);
