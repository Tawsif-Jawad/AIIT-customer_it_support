-- AlterEnum
ALTER TYPE "AutomationState" ADD VALUE 'AWAITING_APPROVAL';

-- CreateTable
CREATE TABLE "AutomationExecutionAuthorization" (
    "runId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "targetRevision" INTEGER NOT NULL,
    "executionKey" TEXT NOT NULL,
    "claimedAt" TIMESTAMPTZ(6),
    "claimToken" TEXT,
    "attempt" INTEGER,
    "receipt" JSONB,

    CONSTRAINT "AutomationExecutionAuthorization_pkey" PRIMARY KEY ("runId")
);

-- CreateIndex
CREATE UNIQUE INDEX "AutomationExecutionAuthorization_approvalId_key" ON "AutomationExecutionAuthorization"("approvalId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationExecutionAuthorization_executionKey_key" ON "AutomationExecutionAuthorization"("executionKey");

-- AddForeignKey
ALTER TABLE "AutomationExecutionAuthorization" ADD CONSTRAINT "AutomationExecutionAuthorization_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AutomationRun"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AutomationExecutionAuthorization" ADD CONSTRAINT "AutomationExecutionAuthorization_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;


ALTER TABLE "AutomationExecutionAuthorization"
  ADD CONSTRAINT unlock_claim_complete CHECK (
    ("claimedAt" IS NULL AND "claimToken" IS NULL AND attempt IS NULL AND receipt IS NULL)
    OR ("claimedAt" IS NOT NULL AND "claimToken" IS NOT NULL AND attempt IS NOT NULL AND attempt BETWEEN 1 AND 2)
  ),
  ADD CONSTRAINT unlock_digest_format CHECK (digest ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT unlock_target_revision CHECK ("targetRevision" >= 0);
