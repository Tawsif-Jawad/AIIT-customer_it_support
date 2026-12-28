-- Plug-and-play auto-join: a computer that joined by itself waits for the CTO (approvalStatus PENDING), and so does the
-- account made for it (autoJoinPending). Existing rows count as approved.
BEGIN;
ALTER TABLE "User" ADD COLUMN "autoJoinPending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ManagedDevice" ADD COLUMN "approvalStatus" TEXT;
ALTER TABLE "ManagedDevice" ADD CONSTRAINT "ManagedDevice_approvalStatus_check" CHECK ("approvalStatus" IS NULL OR "approvalStatus" IN ('PENDING', 'APPROVED'));
COMMIT;
