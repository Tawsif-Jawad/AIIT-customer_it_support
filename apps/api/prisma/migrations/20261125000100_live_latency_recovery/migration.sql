CREATE UNIQUE INDEX "TicketEvent_socc_latency_incident"
  ON "TicketEvent" (("metadata"->>'incidentId'))
  WHERE "eventType" = 'SOCC_LATENCY_ADMITTED';
