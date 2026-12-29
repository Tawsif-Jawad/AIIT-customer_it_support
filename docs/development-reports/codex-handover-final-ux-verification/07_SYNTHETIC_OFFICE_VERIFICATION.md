# Synthetic Office Scenario 20

Ran a separate SOCC instance on loopback port 17070 and the real AIIT synthetic office on 13120. The disposable SOCC data and PostgreSQL directories were separate from owner data. The bridge ran against a clean local clone of `187ee3d02b1d6294241f12caad0503f772fd87b3`. Low-risk repair was enabled for this fixture. Automatic fault generation stayed off.

1. A direct DNS query for `office.test` worked before the fault.
2. A manual, office-wide `dns-fail` fixture caused the DNS query to fail. SOCC rejected a deliberately mismatched repair and its verification returned false.
3. The bridge logged an unsuccessful DNS probe, correlated the fault with AIIT request `REQ-2026-1001`, acknowledged it, identified a DNS resolution failure and selected the low-risk `restart-dns` action.
4. SOCC accepted precisely one action. Its persisted incident became resolved. The independent DNS client again resolved `office.test` to the fixture address.
5. AIIT PostgreSQL contained the request, intake and automation history, one plain-language recovery comment and the ticket-creation audit. Notification rows were delivered to the fixture transport. The repair comment was not a dedicated recovery notification.
6. The AIIT request moved from `AI_HANDLING` to `ASSIGNED_TO_IT`. The bridge outcome still showed verified service restoration and kept ticket confirmation separate. This exposed a gap in automatic outcome reconciliation.

7. A scoped IT Support account reviewed the repair and marked the problem solved through the authorized AIIT workflow. The fictional requester received a plain-language resolution notice, confirmed closure and received the closure notice. The bridge subsequently reported `verified-closed`. PostgreSQL readback showed three status-transition audits and both corresponding notices marked `SENT` by the fixture transport.

The complete DNS repair and IT Support-assisted request lifecycle passed. Automatic reconciliation remains partial. Other supported cases verified by disposable browser tests include network and printer diagnostics, Outlook guidance, fictional account unlock and mailbox provisioning. Those results do not establish recovery of those SOCC incidents.

[Fixture evidence](evidence/scenario-20.json)

## Reproduce in an isolated fixture

From the AIIT repository, start a SOCC instance using a new mode-700 data directory and port 17070. Then start the bridge with a clean clone at the reviewed commit and a private temp directory. Use the same absolute fixture directory for the report and tokens. The second script uses only fictional identities.

```sh
fixture=$(mktemp -d /tmp/aiit-socc-handover.XXXXXX)
mkdir -m 700 "$fixture/data" "$fixture/tmp"
git clone --shared --single-branch --branch development "$PWD" "$fixture/aiit"
ln -s "$PWD/node_modules" "$fixture/aiit/node_modules"
PORT=17070 SOCC_DATA_DIR="$fixture/data" node ../synthetic-office-control-center/server.mjs
```

In a second terminal with the same `fixture` value, run the existing bridge entry point.

```sh
PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin SOCC_TMPDIR="$fixture/tmp" \
SOCC_DATA_DIR="$fixture/data" SOCC_PORT=17070 AIIT_PORT=13120 \
SOCC_AUTONOMOUS_REPAIR=1 SOCC_CLEAN_MANUAL_MODE=1 \
sh ../synthetic-office-control-center/bridge/start-connected.sh "$fixture/aiit"
```

After the isolated bridge reports connected, run these from the AIIT workspace with the same fixture directory. The verification script uses the isolated port and will fail if the DNS result or repair evidence is wrong. Run the confirmation script after the AIIT worker assigns the request.

```sh
report=docs/development-reports/codex-handover-final-ux-verification/evidence
node "$report/verify-socc-dns.mjs" "$fixture/data" >"$fixture/scenario-result.json"
node "$report/confirm-socc-request.mjs" "$fixture"
```
