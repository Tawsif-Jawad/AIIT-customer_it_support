-- AlterTable
ALTER TABLE "AuthSession" ADD COLUMN     "authenticatedAt" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "AutomationExecutionAuthorization" ADD COLUMN     "reconciliationAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AutomationReconciliationDisposition" (
    "runId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationReconciliationDisposition_pkey" PRIMARY KEY ("runId")
);

-- AddForeignKey
ALTER TABLE "AutomationReconciliationDisposition" ADD CONSTRAINT "AutomationReconciliationDisposition_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AutomationExecutionAuthorization"("runId") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AutomationReconciliationDisposition" ADD CONSTRAINT "AutomationReconciliationDisposition_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;


ALTER TABLE "AutomationExecutionAuthorization"
  ADD CONSTRAINT reconciliation_attempt_budget CHECK ("reconciliationAttempts" BETWEEN 0 AND 3);
ALTER TABLE "AutomationReconciliationDisposition"
  ADD CONSTRAINT reconciliation_decision CHECK (decision IN ('ACKNOWLEDGE_VERIFIED', 'CLOSE_UNRESOLVED', 'REFER_INVESTIGATION')),
  ADD CONSTRAINT reconciliation_reason CHECK (char_length(reason) BETWEEN 15 AND 1000);

CREATE FUNCTION protect_reconciliation_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."claimedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'RECONCILIATION_CLAIM_IMMUTABLE';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."claimedAt" IS NOT NULL AND
     ROW(NEW."claimedAt", NEW."claimToken", NEW.attempt, NEW."executionKey", NEW."targetRevision", NEW.digest, NEW."approvalId", NEW."runId")
     IS DISTINCT FROM ROW(OLD."claimedAt", OLD."claimToken", OLD.attempt, OLD."executionKey", OLD."targetRevision", OLD.digest, OLD."approvalId", OLD."runId") THEN
    RAISE EXCEPTION 'RECONCILIATION_CLAIM_IMMUTABLE';
  END IF;
  IF OLD.receipt IS NOT NULL AND NEW.receipt IS DISTINCT FROM OLD.receipt THEN
    RAISE EXCEPTION 'RECONCILIATION_RECEIPT_IMMUTABLE';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER reconciliation_receipt_immutable
  BEFORE UPDATE OR DELETE ON "AutomationExecutionAuthorization"
  FOR EACH ROW EXECUTE FUNCTION protect_reconciliation_receipt();

CREATE FUNCTION protect_reconciliation_disposition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'RECONCILIATION_DISPOSITION_IMMUTABLE';
END
$$;

CREATE TRIGGER reconciliation_disposition_immutable
  BEFORE UPDATE OR DELETE ON "AutomationReconciliationDisposition"
  FOR EACH ROW EXECUTE FUNCTION protect_reconciliation_disposition();
