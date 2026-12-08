-- Tier 2 server operations (mail / DNS): dry-run manifest, approval decision, execution, verification and rollback.
-- Additive only. Written by apps/api/src/infra-ops.ts with standalone statements and a compare-and-set on
-- "generation", never inside a business transaction and never across a mail-server or DNS-provider call.

CREATE TABLE "InfraOperation" (
    "id" TEXT NOT NULL,
    "sbuId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InfraOperation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InfraOperation_kind_check" CHECK ("kind" IN ('mail.ip_block_unblock', 'mail.stop_spam_sender', 'mail.selective_queue_clear', 'dns.remove_record')),
    CONSTRAINT "InfraOperation_status_check" CHECK ("status" IN ('PENDING', 'REJECTED', 'EXPIRED', 'EXECUTING', 'VERIFIED', 'VERIFICATION_FAILED', 'FAILED', 'ROLLING_BACK', 'ROLLED_BACK', 'ROLLBACK_FAILED'))
);
CREATE INDEX "InfraOperation_sbuId_createdAt_idx" ON "InfraOperation"("sbuId", "createdAt");
CREATE INDEX "InfraOperation_createdAt_idx" ON "InfraOperation"("createdAt");
