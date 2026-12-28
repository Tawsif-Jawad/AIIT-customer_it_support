-- Sessions opened from an enrolled device remember that device, and end when it is revoked or gets another owner.
BEGIN;
ALTER TABLE "AuthSession" ADD COLUMN "activeDeviceId" TEXT;

CREATE FUNCTION aiit_revoke_device_launch_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "AuthSession" WHERE "activeDeviceId" = NEW.id;
  RETURN NEW;
END $$;

CREATE TRIGGER revoke_device_launch_sessions
AFTER UPDATE OF "status", "assignedUserId" ON "ManagedDevice"
FOR EACH ROW WHEN (
  (NEW."status" = 'REVOKED' AND OLD."status" IS DISTINCT FROM NEW."status") OR
  OLD."assignedUserId" IS DISTINCT FROM NEW."assignedUserId"
)
EXECUTE FUNCTION aiit_revoke_device_launch_sessions();
COMMIT;
