ALTER TABLE "InboundMail" ADD COLUMN "threadKey" TEXT;
CREATE INDEX "InboundMail_threadKey_idx" ON "InboundMail" ("threadKey");
