-- DW-2A: first staff response for the response SLA (D-02) and idempotent ticket creation (D-11).
ALTER TABLE "Ticket"
  ADD COLUMN "firstRespondedAt" TIMESTAMPTZ(6),
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "idempotencyHash" TEXT;

CREATE UNIQUE INDEX "Ticket_requesterId_idempotencyKey_key" ON "Ticket"("requesterId", "idempotencyKey");

-- Backfill from history: the earliest public comment, status change or escalation
-- by an IT administrator or the CTO. Tickets with no such event stay NULL.
UPDATE "Ticket" t
SET "firstRespondedAt" = r.first_response
FROM (
  SELECT e."ticketId", min(e."createdAt") AS first_response
  FROM "TicketEvent" e
  JOIN "User" u ON u.id = e."actorId"
  JOIN "Role" ro ON ro.id = u."roleId"
  WHERE ro.name IN ('IT_ADMIN', 'CTO')
    AND (e."eventType" IN ('COMMENT_ADDED', 'ESCALATED_TO_CTO') OR e."eventType" LIKE 'STATUS\_CHANGED\_TO\_%')
  GROUP BY e."ticketId"
) r
WHERE r."ticketId" = t.id;
