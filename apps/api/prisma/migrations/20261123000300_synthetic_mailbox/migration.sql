-- CreateTable
CREATE TABLE "SyntheticMailboxSnapshot" (
    "epoch" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "SyntheticMailboxSnapshot_pkey" PRIMARY KEY ("epoch")
);

-- CreateTable
CREATE TABLE "SyntheticMailboxWitness" (
    "epoch" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,

    CONSTRAINT "SyntheticMailboxWitness_pkey" PRIMARY KEY ("epoch")
);


ALTER TABLE "SyntheticMailboxSnapshot"
  ADD CONSTRAINT synthetic_mailbox_generation CHECK (generation >= 0);
ALTER TABLE "SyntheticMailboxWitness"
  ADD CONSTRAINT synthetic_mailbox_witness_shape CHECK (generation >= 0 AND digest ~ '^[0-9a-f]{64}$');

CREATE FUNCTION protect_synthetic_mailbox_witness() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'SYNTHETIC_MAILBOX_WITNESS_IMMUTABLE';
  END IF;
  IF NEW.epoch <> OLD.epoch OR NEW.generation <> OLD.generation + 1 OR NEW.digest = OLD.digest THEN
    RAISE EXCEPTION 'SYNTHETIC_MAILBOX_WITNESS_MUST_ADVANCE';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER synthetic_mailbox_witness_monotonic
  BEFORE UPDATE OR DELETE ON "SyntheticMailboxWitness"
  FOR EACH ROW EXECUTE FUNCTION protect_synthetic_mailbox_witness();
