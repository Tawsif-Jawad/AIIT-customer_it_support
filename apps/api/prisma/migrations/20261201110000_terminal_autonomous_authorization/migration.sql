-- Milestone 9B: owner-approved autonomous repair authorization (cleanup pilot)
CREATE TABLE "TerminalAutonomousAuthorization" (
  "id" TEXT NOT NULL,
  "approvalId" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "terms" JSONB NOT NULL,
  "termsHash" TEXT NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 1,
  "usedExecutions" INTEGER NOT NULL DEFAULT 0,
  "usedDryRuns" INTEGER NOT NULL DEFAULT 0,
  "reservedFiles" INTEGER NOT NULL DEFAULT 0,
  "reservedBytes" INTEGER NOT NULL DEFAULT 0,
  "reservations" JSONB NOT NULL DEFAULT '[]',
  "requestedById" TEXT NOT NULL,
  "decidedById" TEXT,
  "decidedAt" TIMESTAMPTZ(6),
  "revokedAt" TIMESTAMPTZ(6),
  "revokedById" TEXT,
  "revokedReason" TEXT,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TerminalAutonomousAuthorization_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TerminalAutonomousAuthorization_status_check" CHECK ("status" IN ('PENDING_APPROVAL','ACTIVE','REJECTED','REVOKED')),
  CONSTRAINT "TerminalAutonomousAuthorization_budget_check" CHECK ("usedExecutions" >= 0 AND "usedExecutions" <= 3 AND "usedDryRuns" >= 0 AND "usedDryRuns" <= 6
    AND "reservedFiles" >= 0 AND "reservedFiles" <= 30 AND "reservedBytes" >= 0 AND "reservedBytes" <= 3145728)
);
CREATE UNIQUE INDEX "TerminalAutonomousAuthorization_approvalId_key" ON "TerminalAutonomousAuthorization"("approvalId");
CREATE INDEX "TerminalAutonomousAuthorization_status_idx" ON "TerminalAutonomousAuthorization"("status");
ALTER TABLE "TerminalAutonomousAuthorization" ADD CONSTRAINT "TerminalAutonomousAuthorization_approvalId_fkey"
  FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
