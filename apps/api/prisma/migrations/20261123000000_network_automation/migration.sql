-- CreateEnum
CREATE TYPE "AutomationState" AS ENUM ('QUEUED', 'RUNNING', 'RETRY_PENDING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'CANCELLED', 'NEEDS_RECONCILIATION');

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "sbuId" TEXT NOT NULL,
    "ticketVersion" INTEGER NOT NULL,
    "runbookId" TEXT NOT NULL,
    "runbookVersion" TEXT NOT NULL,
    "fixtureId" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "symptom" TEXT,
    "state" "AutomationState" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMPTZ(6),
    "availableAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadline" TIMESTAMPTZ(6) NOT NULL,
    "outcome" TEXT,
    "guidance" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationStepAttempt" (
    "runId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "outcome" TEXT,
    "evidence" JSONB,
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),

    CONSTRAINT "AutomationStepAttempt_pkey" PRIMARY KEY ("runId","number")
);

-- CreateTable
CREATE TABLE "AutomationPolicyDecision" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "attempt" INTEGER,
    "allowed" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationPolicyDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_ticketId_key" ON "AutomationRun"("ticketId");

-- CreateIndex
CREATE INDEX "AutomationRun_fixtureId_state_availableAt_id_idx" ON "AutomationRun"("fixtureId", "state", "availableAt", "id");

-- CreateIndex
CREATE INDEX "AutomationRun_fixtureId_state_leaseUntil_id_idx" ON "AutomationRun"("fixtureId", "state", "leaseUntil", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_ticketId_requesterId_sbuId_key" ON "AutomationRun"("ticketId", "requesterId", "sbuId");

-- CreateIndex
CREATE INDEX "AutomationPolicyDecision_runId_createdAt_idx" ON "AutomationPolicyDecision"("runId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_id_requesterId_sbuId_key" ON "Ticket"("id", "requesterId", "sbuId");

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_ticketId_requesterId_sbuId_fkey" FOREIGN KEY ("ticketId", "requesterId", "sbuId") REFERENCES "Ticket"("id", "requesterId", "sbuId") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AutomationStepAttempt" ADD CONSTRAINT "AutomationStepAttempt_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AutomationRun"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AutomationPolicyDecision" ADD CONSTRAINT "AutomationPolicyDecision_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AutomationRun"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;


ALTER TABLE "AutomationRun"
  ADD CONSTRAINT automation_lease CHECK (
    ("leaseToken" IS NULL) = ("leaseUntil" IS NULL)
    AND ("leaseToken" IS NOT NULL) = (state = 'RUNNING')
  ),
  ADD CONSTRAINT automation_attempt_budget CHECK (attempts BETWEEN 0 AND 2),
  ADD CONSTRAINT automation_deadline CHECK (deadline > "createdAt"),
  ADD CONSTRAINT automation_symptom CHECK (symptom IN ('DNS_FAILURE', 'GATEWAY_FAILURE'));

ALTER TABLE "AutomationStepAttempt"
  ADD CONSTRAINT automation_step_state CHECK (state IN ('CLAIMED', 'OBSERVED', 'ERROR', 'DENIED', 'ABANDONED')),
  ADD CONSTRAINT automation_step_number CHECK (number BETWEEN 1 AND 2),
  ADD CONSTRAINT automation_step_finish CHECK ((state = 'CLAIMED') = ("finishedAt" IS NULL));

ALTER TABLE "AutomationPolicyDecision"
  ADD CONSTRAINT automation_policy_phase CHECK (
    (phase = 'ADMISSION' AND attempt IS NULL)
    OR (phase IN ('DISPATCH', 'FINALIZE') AND attempt IS NOT NULL)
  );
