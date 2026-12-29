# Staging rehearsal

The script exists and sets `DB_REQUIRED=true`. It starts disposable PostgreSQL, authenticated OIDC and local TLS/SMTP fixture processes. It was run against the 25 November handover working tree based on `187ee3d`.

```sh
env -i PATH="$PATH" HOME="$HOME" LC_ALL=C TMPDIR=/tmp PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin npm run test:staging
```

The first attempt omitted the locale on macOS. PostgreSQL refused startup with an explicit hint to set a valid `LC_ALL`. Re-running with `LC_ALL=C` completed. The rehearsal exercises authenticated TLS ingress, OIDC, PostgreSQL, SMTP hostname and CA validation, authentication failure, bounded retries, restart and restored data relationships. The simulated crash boundary produced two SMTP sink acceptances for one durable job with the same Message-ID. Delivery deduplication remains an operations decision.

Final result was one pass, zero failures and zero skips. The exact run timing and restore counts are recorded in [staging evidence](evidence/staging-recovery.json).
