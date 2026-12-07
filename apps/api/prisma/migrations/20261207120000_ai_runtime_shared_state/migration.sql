-- Shared AI runtime state so several API replicas share one advisory cache, one circuit breaker per
-- provider and one daily cost budget. Additive only: new tables, no change to existing data.
-- Times are epoch milliseconds; money is micro-USD.

CREATE TABLE "AIStateEpoch" (
    "id" TEXT NOT NULL,
    "epoch" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "AIStateEpoch_pkey" PRIMARY KEY ("id")
);
INSERT INTO "AIStateEpoch" ("id", "epoch") VALUES ('knowledge', 0);

CREATE TABLE "AIAdvisoryCache" (
    "namespace" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "epoch" BIGINT NOT NULL,
    "value" JSONB NOT NULL,
    "expiresAt" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIAdvisoryCache_pkey" PRIMARY KEY ("namespace","key")
);
CREATE INDEX "AIAdvisoryCache_expiresAt_idx" ON "AIAdvisoryCache"("expiresAt");
CREATE INDEX "AIAdvisoryCache_namespace_createdAt_idx" ON "AIAdvisoryCache"("namespace", "createdAt");

CREATE TABLE "AICircuitBreaker" (
    "provider" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'CLOSED',
    "openedAt" BIGINT NOT NULL DEFAULT 0,
    "probeUntil" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "AICircuitBreaker_pkey" PRIMARY KEY ("provider"),
    CONSTRAINT "AICircuitBreaker_state_check" CHECK ("state" IN ('CLOSED', 'OPEN'))
);

CREATE TABLE "AIDailyBudget" (
    "day" TEXT NOT NULL,
    "spent" BIGINT NOT NULL DEFAULT 0,
    "reserved" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "AIDailyBudget_pkey" PRIMARY KEY ("day"),
    CONSTRAINT "AIDailyBudget_nonnegative_check" CHECK ("spent" >= 0 AND "reserved" >= 0)
);
