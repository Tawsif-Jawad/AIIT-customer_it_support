CREATE UNIQUE INDEX "TicketEvent_socc_live_service_incident"
  ON "TicketEvent" (("metadata"->>'incidentId'))
  WHERE "eventType" IN ('SOCC_LIVE_DNS_ADMITTED', 'SOCC_LIVE_HTTP_ADMITTED', 'SOCC_LIVE_PACKET_ADMITTED', 'SOCC_LIVE_LINK_ADMITTED', 'SOCC_LIVE_GATEWAY_ADMITTED');
