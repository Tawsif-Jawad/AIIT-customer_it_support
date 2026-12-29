CREATE TABLE "InboundMail" (
  id text PRIMARY KEY,
  digest text NOT NULL,
  payload jsonb,
  "senderId" text,
  "senderSbuId" text,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','APPLIED','QUARANTINED','FAILED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  "availableAt" timestamptz NOT NULL DEFAULT now(),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "ticketId" text REFERENCES "Ticket"(id) ON DELETE SET NULL ON UPDATE NO ACTION,
  reason text
);
CREATE INDEX "InboundMail_pending" ON "InboundMail" ("availableAt", id) WHERE state = 'PENDING';
