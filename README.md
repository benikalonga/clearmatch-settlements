# Clearmatch

**Offline-first settlement reconciliation for card and wallet payments.** Finance clerks import the
sales they expected to be paid for, record each acquirer **payout batch**, and let the matcher tie
them together, by **reference** first and then by **unique amount inside a date window**. Fees are
checked against the **MDR schedule**, chargebacks are tracked to their response deadline, and a batch
only **closes** when every line is resolved and the bank deposit equals the net payout.

![stack](https://img.shields.io/badge/stack-TypeScript%20·%20React%20·%20Node.js%20·%20MariaDB-047857)
![offline](https://img.shields.io/badge/offline--first-PWA-0ea5e9)
![license](https://img.shields.io/badge/license-MIT-blue)

## Features

### Exceptions
* Three lanes: **missing settlement** (open sales past the T+3 SLA), **paid but unknown** (payout lines
  with no sale) and **fee variances** (charged fee vs `MDR bps + fixed fee`, 2 minor units tolerance).
* Supervisors write off an exception with a reason.

### Sales
* Paste `REF,SCHEME,AMOUNT,DATE` lines from a till or web-shop export; each line is validated and errors
  are listed per line. Duplicate references are skipped server-side.
* Filter open, matched and written-off sales; the match rule (`REF`, `AMOUNT_DATE`, `MANUAL`) is shown.

### Payouts
* Record a batch by pasting `REF,SCHEME,GROSS,FEE` lines plus chargebacks withheld and the net amount;
  the batch must **tie out** (gross − fees − chargebacks = net) before it can be saved.
* The server **auto-matches**: exact reference + amount, then same amount captured up to 5 days before
  the payout date, only when exactly one sale and one line qualify (no guessing between equal amounts).
* Manual match from a list of same-amount candidates, undo (`SUPERVISOR`), and **close** against the
  bank statement amount.

### Chargebacks
* Log notices against a sale reference (amount ≤ the sale), with a 10-day response deadline.
* Supervisors record the outcome: won or lost.

### Reports (online)
* `GET /api/reports/recon`: open sales, unresolved lines, total fee variance and open chargebacks per merchant.

## Roles and scope

| Role | Can |
| --- | --- |
| `CLERK` | import sales, record payouts, match manually, log chargebacks |
| `SUPERVISOR` | undo matches, write off exceptions, resolve chargebacks, close batches |

The device **sync scope** is a list of merchant account codes (`MER_01`). Only order references,
schemes, amounts and dates are stored: **no card numbers, cardholder names or bank details**.

## Domain commands

| Command | Rules enforced server-side |
| --- | --- |
| `sale.import` | `CLERK`, merchant in scope, up to 500 rows, duplicate references ignored |
| `payout.record` | `CLERK`, unique line references, batch ties out, fee variance stored, auto-match |
| `match.manual` / `match.undo` | open batch, open sale of the same merchant and amount; undo is `SUPERVISOR` |
| `exception.writeoff` | `SUPERVISOR`, open sale or unmatched line, reason required |
| `chargeback.open` / `chargeback.resolve` | sale exists, amount ≤ sale; resolve is `SUPERVISOR` |
| `batch.close` | `SUPERVISOR`, no unresolved lines, bank amount equals the net |

## Data model (MariaDB)

| Table | Purpose |
| --- | --- |
| `sales` | expected sales with match status, batch and rule |
| `payouts` | acquirer batches: date, chargebacks, net, bank amount, status |
| `payout_lines` | gross, fee, fee variance and the matched sale per line |
| `chargebacks` | disputes with reason, response deadline and outcome |
| `sync_mutations`, `sync_change_log` | exactly-once command log and the change feed devices pull |

## Architecture

```
apps/
  web/      React 18 + Vite PWA (TypeScript). Dexie (IndexedDB) holds every synced row and the outbox.
  server/   Node.js 20 + Express API (TypeScript). MariaDB through the official `mariadb` driver.
packages/
  shared/   Domain rules, validation schemas (zod) and money helpers used by both sides, with unit tests.
```

### Offline-first sync

1. **Every write is a command.** The app never edits server rows directly. It writes an optimistic
   local row (flagged *pending sync*) and appends a command with a client-generated `mutationId` to an
   IndexedDB **outbox**, in the same local transaction.
2. **Push.** When the device is online the outbox is sent in order to `POST /api/sync/push`. Each
   command runs in its own MariaDB transaction and is recorded in `sync_mutations`, so a replayed
   command returns its first result: commands are applied **exactly once**.
3. **Validate on the server.** Business rules are enforced against authoritative data. A broken rule
   rejects the command; the device shows it under *Sync issues* where it can be retried or discarded
   (discarding also removes the optimistic row).
4. **Pull.** Applied commands append row snapshots to `sync_change_log`. Devices pull them incrementally
   by sequence number (`GET /api/sync/pull?since=`), filtered by the device's **sync scope**.
5. **Background loop.** Sync runs on start, when the network returns, when the app becomes visible and
   every 15 seconds, with exponential back-off on failure. The service worker caches the app shell only;
   API data never goes through the HTTP cache.

Reports marked *online* in the app are computed by the server and need a connection; every other
screen reads IndexedDB and works offline.

## Getting started

Requirements: **Node.js 20.11+** and **MariaDB 10.6+** running locally or on your network. No Docker needed.

```bash
npm install
cp apps/server/.env.example apps/server/.env   # then replace every CAPITALISED placeholder
npm run db:migrate                              # creates the database and applies migrations/
npm run db:seed                                 # optional demo reference data (codes only)
npm run dev                                     # API on :4000, PWA on :5173 (proxied /api)
```

Open `http://localhost:5173`, then use **Settings** to choose the operator code, roles and sync scope
of this device. Install the app from the browser menu to use it as a standalone PWA.

| Script | What it does |
| --- | --- |
| `npm run dev` | API (tsx watch) and web (Vite) together |
| `npm run build` | Production build of the API (`apps/server/dist`) and the PWA (`apps/web/dist`) |
| `npm run typecheck` | Strict TypeScript check of every workspace |
| `npm test` | Unit tests of the shared domain rules (Vitest) |
| `npm run db:migrate` / `db:seed` | Apply SQL migrations / load demo reference data |

## Configuration

All configuration lives in `apps/server/.env` (see `.env.example`). Every value in the example is a
`CAPITALISED_PLACEHOLDER`; nothing real is committed.

| Variable | Meaning |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MariaDB connection |
| `CORS_ORIGIN` | Comma separated list of allowed browser origins |
| `ORG_NAME`, `ORG_CONTACT` | Placeholders printed on documents |

## Security and privacy

* **No personal data.** People, sites and counterparties are identified by opaque codes
  (`USER_001`, `SITE_001`…). Names, addresses, phone numbers and e-mails are deliberately not modelled;
  labels in the seed are `CAPITALISED_PLACEHOLDERS`.
* **No passwords or API keys.** The API expects an identity-aware proxy (OIDC, mTLS…) in front of it
  that injects verified `X-Actor-Id`, `X-Actor-Roles` and `X-Sync-Scope` headers. The headers set by the
  Settings screen are for local development only. Never expose the API directly.
* Every command is validated with zod and by server-side rules, runs in a transaction, and is
  audit-logged with actor, device and result in `sync_mutations`.

## License

[MIT](LICENSE): free to use, modify and distribute.
