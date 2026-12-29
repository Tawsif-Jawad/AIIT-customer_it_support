ALTER TABLE "User" ADD COLUMN "preferredLanguage" TEXT;
ALTER TABLE "User" ADD CONSTRAINT "User_preferredLanguage_supported"
  CHECK ("preferredLanguage" IN ('en', 'bn'));

CREATE UNIQUE INDEX "TicketEvent_socc_dns_incident"
  ON "TicketEvent" (("metadata"->>'incidentId'))
  WHERE "eventType" = 'SOCC_DNS_ADMITTED';
