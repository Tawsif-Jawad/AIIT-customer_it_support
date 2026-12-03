ALTER TABLE "NotificationJob" DROP CONSTRAINT "NotificationJob_state_check";
ALTER TABLE "NotificationJob" ADD CONSTRAINT "NotificationJob_state_check"
CHECK (state IN ('QUEUED','PROCESSING','DISPATCHING','DELIVERY_UNKNOWN','RECONCILING','REFERRED_TO_IT','SENT','FAILED'));

-- The old worker could dispatch after claiming PROCESSING or return a failed
-- transport to QUEUED without knowing whether SMTP had already accepted it.
WITH fenced AS (
  UPDATE "NotificationJob" AS job
  SET state='DELIVERY_UNKNOWN', "leaseUntil"=NULL, "leaseToken"=NULL, "lastError"='SMTP_OUTCOME_UNKNOWN'
  FROM "Notification" AS n
  WHERE n.id=job."notificationId" AND n.channel='EMAIL_AND_IN_APP'
    AND (job.state='PROCESSING' OR (job.state='QUEUED' AND job.attempts>0))
  RETURNING job.id, job."notificationId", job.attempts
), noticed AS (
  UPDATE "Notification" AS n
  SET status='PROCESSING', "errorDetails"='SMTP_OUTCOME_UNKNOWN'
  FROM fenced f WHERE n.id=f."notificationId"
  RETURNING n.id, n."recipientId"
)
INSERT INTO "AuditLog" ("sbuId", action, resource, "resourceId", details)
SELECT u."sbuId", 'NOTIFICATION_EMAIL_DELIVERY_UNKNOWN', 'NotificationJob', f.id,
       jsonb_build_object('notificationId', f."notificationId", 'attempt', f.attempts)
FROM fenced f JOIN noticed n ON n.id=f."notificationId" JOIN "User" u ON u.id=n."recipientId";
