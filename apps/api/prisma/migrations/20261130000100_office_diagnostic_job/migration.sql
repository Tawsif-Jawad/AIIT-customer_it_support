CREATE TABLE "OfficeDiagnosticJob" (
  "id" text PRIMARY KEY,
  "ticketId" text NOT NULL UNIQUE,
  "state" text NOT NULL DEFAULT 'PENDING' CHECK ("state" IN ('PENDING','RUNNING','COMPLETED','FAILED','CANCELLED')),
  "attempts" integer NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "nextAt" timestamptz(6) NOT NULL DEFAULT now(),
  "lease" text,
  "leaseUntil" timestamptz(6),
  "createdAt" timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT "OfficeDiagnosticJob_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket" ("id")
    ON DELETE CASCADE ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  CHECK (("state" = 'RUNNING') = ("lease" IS NOT NULL AND "leaseUntil" IS NOT NULL))
);
CREATE INDEX "OfficeDiagnosticJob_state_nextAt_idx" ON "OfficeDiagnosticJob" ("state", "nextAt");
