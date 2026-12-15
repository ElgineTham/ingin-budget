# Spec: Cloud backups (second Upstash database) and tab navigation

## Goal
Every successful change to the shared ledger is also copied, as a timestamped snapshot, to a second Upstash Redis database that keeps the last 100 snapshots. Elgine and Celine can see that list in the app and restore any snapshot, which protects against both a lost main database and a mistaken edit or delete. The local Export/Import screen is removed. In the same pass the dashboard puts "Add expense" and "Record payment" directly under the balance cards, and History and Backups move to a bottom tab bar, because they lead to other pages while the two actions are the core job.

This builds on `specs/ledger-core.md`, `specs/dashboard-ui.md`, `specs/shared-storage.md`, `specs/ui-design.md`, `specs/ui-lively.md` and `specs/ui-clarity.md`. They stay valid except where this spec says **Supersedes**.

## Interface Contract

### Files
- **Developer-owned:** `src/` (mainly `src/ui/app.ts`, `src/ui/api.ts`, `src/ui/messages.ts`, `src/style.css`), `server/handler.ts`, new `server/backup-store.ts`, `api/ledger.ts`, new `api/backups.ts`, `.env.example`, `DEPLOY.md`, `package.json`, `package-lock.json`, `tsconfig.json`, `index.html`.
- **Tester-owned:** `tests/` only. New files such as `tests/backups-server.test.ts`, `tests/backup-store-contract.test.ts`, `tests/ui-backups.test.ts`, `tests/ui-tabs.test.ts`. The tester writes its own in-memory `BackupStore` fake and `RedisLike` fake inside `tests/`.
- **Existing tests:** they must keep passing, **except** tests that check behavior this spec explicitly supersedes (listed under "Supersedes" below). The tester may update or delete only those tests, and must list every changed or deleted test (file and name) with the superseding AC in its report.
- **Test command:** `npm test`. Also `npx tsc --noEmit` and `npm run build` must exit 0.
- DOM test files start with the same two `@vitest-environment` lines as before. Server tests run in plain Node.

### Part 1: Server

#### `server/handler.ts` additions
```ts
export interface BackupMeta {
  id: string;            // "<savedAtMs>-<version>", e.g. "1710511620000-7"; matches /^\d{1,16}-\d{1,16}$/
  savedAt: string;       // deps.now().toISOString() at the moment of the save
  version: number;       // the main-store version that was written
  label: string;         // what changed, see "Labels"
  expenseCount: number;  // number of expenses in the saved ledger
  paymentCount: number;  // number of settlements in the saved ledger
}
export interface BackupStore {
  add(meta: BackupMeta, data: unknown): Promise<void>; // stores it as newest; keeps only the newest MAX_BACKUPS
  list(): Promise<BackupMeta[]>;                       // newest first, at most MAX_BACKUPS
  get(id: string): Promise<unknown | null>;            // the snapshot's ledger JSON, or null if unknown/evicted
}
export interface ServerDeps {
  store: LedgerStore;
  passcode: string | undefined;
  backups?: BackupStore;          // undefined = backups not configured
  now?: () => Date;               // default () => new Date()
  log?: (message: string) => void; // default console.error
}
export const MAX_BACKUPS = 100;
export const BACKUP_TIMEOUT_MS = 3000;
```
Existing callers that pass only `{ store, passcode }` keep working unchanged.

#### Snapshot after every successful write
- Whenever `handleRequest` gets `{ ok: true }` from `store.compareAndSet` and is about to return 200 (including the first-load seed on `GET /api/ledger`, every POST action, and `restoreBackup`), it calls `backups.add(meta, data)` exactly once with the data it just wrote, **before** returning the response. Failed CAS attempts that are retried produce no snapshot; only the final success does.
- A request that changes nothing produces no snapshot: a `GET` that only reads, and any request that ends in an error response.
- If `backups` is undefined, nothing is attempted.
- **Never blocks the save:** if `add` rejects, or has not settled within `BACKUP_TIMEOUT_MS` (3000 ms), the handler calls `log` once with a message that starts with `Backup failed` and contains neither the passcode nor any ledger data, and returns exactly the response it would have returned without backups (same status and body).
- `meta.savedAt` and the `id` use one `deps.now()` call. `meta.version` is the version returned by CAS.

#### Labels (exact text; `<description>` and names are as stored, no truncation)
| Cause | `label` |
|---|---|
| Seed written by `GET` | `Started fresh` |
| `addPerson` | `Added <name>` |
| `addExpense` | `Added "<description>"` |
| `updateExpense` | `Edited "<new description>"` |
| `deleteExpense` | `Deleted "<description of the deleted expense>"` |
| `addSettlement` | `Recorded a payment from <from name> to <to name>` |
| `deleteSettlement` | `Deleted a payment from <from name> to <to name>` |
| `replace` | `Replaced all data` |
| `restoreBackup` | `Restored the backup from <savedAt of the restored snapshot>` (the ISO string) |
| A POST action that first had to seed an empty store | the seed itself gets `Started fresh`, then the action gets its own label (two snapshots) |

#### New POST action on `/api/ledger`: `restoreBackup`
- Body `{ "action": "restoreBackup", "id": <string> }`. `id` missing → 400 `BAD_REQUEST` (as for other missing properties). `id` not a string or not matching `/^\d{1,16}-\d{1,16}$/` → 400 `BAD_REQUEST`.
- `backups` undefined → 503 `{ error: { code: "BACKUP_NOT_CONFIGURED" } }`.
- `backups.get(id)` rejects → 503 `BACKUP_UNAVAILABLE`.
- `get` returns null → 422 `UNKNOWN_BACKUP`.
- Snapshot data fails `Ledger.fromJSON` → 422 `INVALID_DATA`; lacks Elgine or Celine → 422 `MISSING_MEMBERS`.
- Otherwise it is written exactly like `replace` (same CAS retry loop, same 409 `CONFLICT` after `MAX_ATTEMPTS`), returns 200 `{ version, data }`, and then gets its own snapshot (labelled as above). Restoring never deletes or changes existing snapshots.
- The `replace` action stays on the server unchanged (the UI no longer uses it).

#### New endpoint `GET /api/backups`
- Same passcode check as `/api/ledger`, applied in the same order (404 for unknown paths first, then 500 `SERVER_MISCONFIGURED`, then 401 `UNAUTHORIZED` with `WWW-Authenticate: Bearer`, then method check).
- Methods other than GET → 405 `METHOD_NOT_ALLOWED` with `Allow: GET`.
- `backups` undefined → 503 `BACKUP_NOT_CONFIGURED`. `list()` rejects → 503 `BACKUP_UNAVAILABLE`.
- Success → 200 `{ "backups": BackupMeta[] }` exactly as `list()` returned it (newest first). Never includes ledger data. Same `Content-Type` and `Cache-Control: no-store` headers as `/api/ledger`.
- `handleRequest` serves both `/api/ledger` and `/api/backups`; any other path → 404 `NOT_FOUND` as before.

#### `server/backup-store.ts`
```ts
import type { RedisLike } from "./redis-store.js";
export function createRedisBackupStore(redis: RedisLike, prefix?: string): BackupStore; // default prefix "ingin-budget:backup"
```
- Uses only `redis.eval`. Each snapshot's data is one Redis string key `<prefix>:data:<id>` holding `"j:" + JSON`; metadata is one Redis list `<prefix>:index` of `"j:" + JSON(meta)`, newest at the head.
- `add` runs as one Lua script: set the data key, push the meta to the head, and when the list is longer than 100, delete the data keys of the evicted entries and trim the list to 100. A failed `add` leaves no partial snapshot.
- `list` returns at most 100 metas, newest first. `get` returns the parsed data, or null if the key is missing. Adding an `id` that already exists replaces the old entry (no duplicate rows).
- Stored values that don't start with `j:` or don't parse → the call rejects.

#### `api/backups.ts` and `api/ledger.ts`
- `api/backups.ts` is a Vercel Web-standard function like `api/ledger.ts` (`export default { fetch }`) delegating to `handleRequest`.
- Both build `deps.backups` from the env vars `BACKUP_UPSTASH_REDIS_REST_URL` and `BACKUP_UPSTASH_REDIS_REST_TOKEN`, or else `BACKUP_KV_REST_API_URL` and `BACKUP_KV_REST_API_TOKEN` (the names Vercel creates when the database is connected with the prefix `BACKUP`). If neither pair is complete, `backups` is undefined. If building the backup client throws (for example a malformed URL such as `redis://bad`), `backups` is also undefined, so `/api/ledger` keeps working and `/api/backups` answers 503 `BACKUP_NOT_CONFIGURED`. Nothing secret is logged.
- Testable through the default exports: with `APP_PASSCODE` valid and an authorized `GET /api/backups`, these env cases return 503 `BACKUP_NOT_CONFIGURED`: no backup vars; URL only; token only; `BACKUP_UPSTASH_REDIS_REST_URL` with `BACKUP_KV_REST_API_TOKEN` (mixed halves); only the main-database vars; a complete pair whose URL is `redis://bad`. A complete pair (either naming) pointing at an unreachable `https://127.0.0.1:9` returns 503 `BACKUP_UNAVAILABLE`.
- `.env.example` gets placeholder lines for the backup pair. `DEPLOY.md` explains how to create the second database in Vercel (Storage → Upstash → Create, connect with prefix `BACKUP`) and that the app works without it, just without backups.

### Part 2: Client API (`src/ui/api.ts`)
- `ApiAction` adds `{ action: "restoreBackup"; id: string }`.
- `ApiErrorCode` adds `"UNKNOWN_BACKUP" | "BACKUP_UNAVAILABLE" | "BACKUP_NOT_CONFIGURED"`.
- Response mapping for `act` additions: 422 `UNKNOWN_BACKUP` → `UNKNOWN_BACKUP`; 503 with body code `BACKUP_UNAVAILABLE` or `BACKUP_NOT_CONFIGURED` → that code; other 503s stay `SERVER_ERROR`.
- New `Api` method:
  ```ts
  listBackups(): Promise<{ ok: true; backups: BackupMeta[] } | { ok: false; code: "UNAUTHORIZED" | "NETWORK" | "SERVER_ERROR" | "BACKUP_UNAVAILABLE" | "BACKUP_NOT_CONFIGURED" }>;
  ```
  `GET baseUrl + "/api/backups"` with the same `Authorization` header and 15 s timeout as `load`. 200 with a body whose `backups` is an array of objects with the six `BackupMeta` fields of the right types → ok (in the same order); any other 200 body → `SERVER_ERROR`. 401 → `UNAUTHORIZED`; 503 with a backup code → that code; network failure or timeout → `NETWORK`; anything else → `SERVER_ERROR`. No passcode stored → `UNAUTHORIZED` with no fetch. `BackupMeta` is exported from `src/ui/api.ts` with the same shape as on the server.

### Part 3: UI

#### Messages (`messageFor`, exact text)
- `UNKNOWN_BACKUP`: `That backup no longer exists.`
- `BACKUP_UNAVAILABLE`: `Can't reach the backup database. Try again.`
- `BACKUP_NOT_CONFIGURED`: `Backups aren't set up on the server yet.`
- **Supersedes** `SAVE_FAILED`: now `Couldn't save on this device.`

#### Tab bar (new)
- A `<nav data-testid="tab-bar">` fixed to the bottom of the viewport on the **dashboard, history and backups** routes only (not on breakdown, forms, not-found, passcode, loading or load-error screens), in both local and sync mode.
- It contains exactly three links, in this order:

  | testid | href | text |
  |---|---|---|
  | `nav-home` (new) | `#/` | `Home` |
  | `nav-history` | `#/history` | `History` |
  | `nav-backup` | `#/backup` | `Backups` (**supersedes** `Backup`) |

- The link for the current route has `aria-current="page"`; the others have no `aria-current`.
- Style: Paper background, 1px Line top border, three equal columns, each at least 56px tall plus `env(safe-area-inset-bottom)` padding on the bar, 15px text; active tab Ink weight 600 with a 2px Ink indicator line at its top edge; inactive tabs Muted weight 500. No icons. Page content always reserves space so nothing is hidden behind the bar.
- **Supersedes:** the `back-link` is removed from the History and Backups screens (the tab bar replaces it). Breakdown, forms and not-found keep their back or cancel links.

#### Dashboard
- Order of test-id elements: `h1` row, then `sync-refresh` (sync mode only), the two person cards (with their dropdowns), `dashboard-hint` (when shown), then `nav-record-payment` and `nav-add-expense`, then the tab bar.
- **Supersedes** the dashboard dock from `specs/ui-clarity.md`: `nav-record-payment` (secondary, left) and `nav-add-expense` (primary, right) sit in a normal-flow row directly under the cards (or under `dashboard-hint`), 24px below them, equal widths, 12px gap, 52px tall. They are not sticky. When a card's dropdown is open, the row moves down with it.
- `sync-refresh` moves to the right end of the title row, on the same line as the `h1`: a quiet text button (Ink 15px weight 500, no border, at least 44px tall). Text, behavior and testid unchanged.
- The old quiet History/Refresh/Backup row is gone.

#### Backups screen (`#/backup`, title `Backups`)
- **Supersedes** the whole old Backup screen: `export-text`, `export-download`, `import-file`, `import-text`, `import-submit` and `import-confirm*` no longer exist anywhere in the UI. The pure helpers `exportText`, `exportFilename` and `parseBackup` in `src/ui/storage.ts` stay exported and unchanged.
- **Local mode** (no `deps.api`): `h1` `Backups`, then `backups-unavailable` with the text `Backups are only available in the shared app.` Nothing else besides the tab bar.
- **Sync mode**, in order:
  1. `h1` `Backups`.
  2. `backups-explain`: `A copy is saved after every change. The last 100 are kept.`
  3. On entering the route (each `hashchange` into `#/backup`, and on first render if the app starts there after load), call `api.listBackups()` once. Re-renders caused by other things (for example a background load) do not call it again.
     - While waiting: `backups-loading` with `Loading backups...`.
     - On failure: `backups-error` (role `alert`) with `messageFor(code)`; for `UNAUTHORIZED`, the app shows the passcode screen exactly as for other `UNAUTHORIZED` results.
     - On success with an empty list: `backups-empty` with `No backups yet.`
     - On success otherwise: one `backup-row-<id>` per backup in the order returned, each containing:
       - `backup-time-<id>`: `new Date(savedAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })`.
       - `backup-label-<id>`: the label as text.
       - `backup-detail-<id>`: `<n> expense(s), <m> payment(s)` with singular for exactly 1, e.g. `1 expense, 0 payments`, `3 expenses, 1 payment`.
       - `backup-restore-<id>`: `<button>` `Restore`.
     - A response that arrives after the user left `#/backup` changes nothing on screen.
  4. Clicking `backup-restore-<id>` shows `backup-confirm` inside that row (only one confirmation at a time across the list), containing a `<p>` with `Replace the shared ledger with this backup? You can undo it by restoring a newer one.`, a `backup-confirm-no` button `No` (left) and a `backup-confirm-yes` button `Yes, restore` (right, danger style, at least 24px from `No`). `No` removes the confirmation and makes no call.
  5. `backup-confirm-yes` calls `act({ action: "restoreBackup", id })` with the button disabled while waiting (as other sync actions). Success → the app holds the returned ledger, updates the cache like any other successful action, and navigates to `#/`. Failure → `form-error` on the Backups screen with `messageFor(code)` (`NETWORK` uses the existing `NETWORK_ACTION` text, like other actions); the confirmation closes and the list stays.
  6. `lock-button` (unchanged behavior) at the end of the screen, at least 24px below the list.
- All labels, names and descriptions are rendered as text (no HTML interpretation).

#### Layout rules (reviewer, headless Chrome at 320, 375, 480px, light and dark)
- L-1: Tab bar pinned to the viewport bottom on dashboard, history and backups; three equal tabs at least 56px tall; active tab visually distinct (weight and indicator), contrast at least 4.5:1 for active and inactive text in both themes.
- L-2: On the dashboard, `nav-record-payment` and `nav-add-expense` are fully visible without scrolling on a 375x667 viewport with the seeded data and with a collapsed Scenario-A-sized dashboard (4 people), 24px below the last card, 52px tall, 12px apart, `Record payment` on one line at 320px.
- L-3: When scrolled to the end, the last content of every tabbed screen is fully above the tab bar.
- L-4: `sync-refresh` shares a line with the title, right-aligned, at least 44px tall, and does not push the title onto two lines at 320px.
- L-5: Backup rows follow the history-row spacing from `specs/ui-clarity.md` (time 13px Muted on top, label then detail, `Restore` at least 44px tall); confirmation buttons at least 24px apart.
- L-6: All earlier quality rules still hold: no horizontal overflow at 320px, 44px tap targets, 16px inputs, no new colors outside the tokens, no shadows, gradients, uppercase or external URLs, reduced motion respected, built CSS at most 16 kB.

## Acceptance Criteria

### Correct behavior
**Server**
- AC-1: With a backup fake and `now` fixed at `2024-03-15T14:07:00.000Z`, `POST addExpense` (Groceries 9001 paid by p1 split equally between p1 and p2) on a seeded store at version 1 returns the same 200 body as without backups, and the fake receives exactly one `add` with meta `{ id: "1710511620000-2", savedAt: "2024-03-15T14:07:00.000Z", version: 2, label: "Added \"Groceries\"", expenseCount: 1, paymentCount: 0 }` and data deep-equal to the response's `data`.
- AC-2: The first `GET /api/ledger` on an empty store produces one snapshot labelled `Started fresh` with version 1, 0 expenses and 0 payments. A second `GET` produces none.
- AC-3: Labels: `addPerson` Bob → `Added Bob`; `updateExpense` e1 with description `Food` → `Edited "Food"`; `deleteExpense` e1 (description `Groceries`) → `Deleted "Groceries"`; `addSettlement` p2→p1 → `Recorded a payment from Celine to Elgine`; `deleteSettlement` of that → `Deleted a payment from Celine to Elgine`; `replace` → `Replaced all data`; a POST `addExpense` on an empty store → two snapshots, `Started fresh` (version 1) then `Added "<description>"` (version 2).
- AC-4: `GET /api/backups` with a fake holding three metas returns 200 `{ backups: [...] }` deep-equal to the fake's `list()` result, in the same order, with `Cache-Control: no-store`, and no `data` field anywhere.
- AC-5: `restoreBackup` with an id whose snapshot has 1 expense: the main store is replaced with that data (CAS from the current version), the response is 200 with that data and the new version, and a new snapshot is added labelled `Restored the backup from <savedAt of that snapshot>`. Existing snapshots are untouched.
- AC-6: Retries: when the first CAS fails (version moved) and the second succeeds, exactly one snapshot is added, with the version that finally succeeded.

**Backup store** (with a faithful in-memory `RedisLike` running the scripts' effects, or with real Redis when `RUN_REDIS_TESTS=1` and the `BACKUP_` or default Upstash env vars are set)
- AC-7: `add` 3 metas then `list` → newest first; `get(id)` returns each data deep-equal.
- AC-8: Adding 101 snapshots keeps exactly 100; the first-added is gone from `list` and `get` returns null for it; the 100 newest are in newest-first order.
- AC-9: Adding an existing `id` again leaves one entry for that id, with the newer meta and data, at the head.

**Client API**
- AC-10: `listBackups()` sends `GET /api/backups` with `Authorization: Bearer <passcode>` and returns `{ ok: true, backups }` for a valid 200 body; returns `UNAUTHORIZED` without fetching when no passcode is stored.
- AC-11: `act({ action: "restoreBackup", id })` sends that exact JSON body to `/api/ledger` and maps 200 to `{ ok: true, version, ledger }`.

**UI**
- AC-12: Tab bar on the dashboard (local mode): `tab-bar` contains `nav-home`, `nav-history`, `nav-backup` in that order with texts `Home`, `History`, `Backups` and hrefs `#/`, `#/history`, `#/backup`; `nav-home` has `aria-current="page"`, the others none. On `#/history` only `nav-history` is current; on `#/backup` only `nav-backup`.
- AC-13: `tab-bar` is absent on `#/breakdown/p2/p1`, `#/expense/new`, `#/payment/new`, a not-found route, and the passcode, loading and load-error screens.
- AC-14: Dashboard order: the two person cards, then (when empty) `dashboard-hint`, then `nav-record-payment`, then `nav-add-expense`, then `tab-bar`. `nav-record-payment` and `nav-add-expense` keep their hrefs and texts. In sync mode `sync-refresh` comes before the first person card.
- AC-15: History and Backups screens have no `back-link`; breakdown and the forms still have theirs.
- AC-16: Backups screen in sync mode with a fake `listBackups` returning two metas: `backups-explain` text as specified; rows `backup-row-<id>` in returned order; `backup-label-<id>` equals the label; `backup-detail-<id>` reads `1 expense, 0 payments` for counts (1, 0) and `3 expenses, 1 payment` for (3, 1); `backup-time-<id>` equals the specified `toLocaleString` call on its `savedAt`; each row has `backup-restore-<id>` `Restore`.
- AC-17: While `listBackups` is pending, `backups-loading` reads `Loading backups...`; an empty list shows `backups-empty` `No backups yet.`
- AC-18: Restore flow: click `backup-restore-<id>` → `backup-confirm` with the exact question, `No` and `Yes, restore`; `No` removes it and no `act` is made; `Yes, restore` makes exactly one `act({ action: "restoreBackup", id })`, the button is disabled while pending, and on success the hash is `#/`, the dashboard shows the returned ledger, and the cache holds it.
- AC-19: Opening a second row's confirmation closes the first.
- AC-20: `listBackups` is called exactly once per entry into `#/backup`: entering, then a background re-render (for example a completed `sync-refresh` load) → 1 call in total; leaving and returning → 2 calls in total.
- AC-21: Local mode `#/backup` shows `Backups` and `backups-unavailable` with the exact text, no `lock-button`, and none of the removed export/import test ids exist.
- AC-22: `lock-button` remains on the sync Backups screen and still clears the passcode and cache and shows the passcode screen.

### Invalid input / error behavior
- AC-23: `restoreBackup` with `id` missing, `id: 5`, `id: ""`, `id: "abc"`, `id: "1-2-3"`, `id: "12345678901234567-1"` (17 digits) → 400 `BAD_REQUEST`, with no CAS and no `backups.get` call.
- AC-24: `restoreBackup` with a well-formed unknown id → 422 `UNKNOWN_BACKUP`, no CAS, no new snapshot. Snapshot data that is invalid ledger JSON → 422 `INVALID_DATA`; valid but without Celine → 422 `MISSING_MEMBERS`; in both cases no CAS and no snapshot.
- AC-25: Without `backups` configured: `GET /api/backups` and `restoreBackup` → 503 `BACKUP_NOT_CONFIGURED`; all other requests behave exactly as before (the existing server tests still pass unchanged).
- AC-26: `backups.list()` rejecting → `GET /api/backups` 503 `BACKUP_UNAVAILABLE`; `backups.get()` rejecting → `restoreBackup` 503 `BACKUP_UNAVAILABLE`, no CAS.
- AC-27: `backups.add()` rejecting → the save still returns the normal 200 body, the main store holds the new data, and `log` is called once with a message starting `Backup failed` that contains neither the passcode nor the expense description.
- AC-28: `backups.add()` never settling → the handler still responds within `BACKUP_TIMEOUT_MS` plus a small margin (fake timers allowed) with the normal 200 body, and logs `Backup failed...` once.
- AC-29: `/api/backups` auth and methods: wrong or missing passcode → 401 with `WWW-Authenticate: Bearer` and no `list` call; server passcode invalid → 500 `SERVER_MISCONFIGURED`; `POST`, `PUT`, `DELETE` → 405 with `Allow: GET`; `/api/backupsx` → 404.
- AC-30: Errors produce no snapshot: a 422 (e.g. `OVERPAYMENT`), a 409 `CONFLICT` after `MAX_ATTEMPTS`, a 401 and a 400 each leave the backup fake with zero `add` calls.
- AC-31: `listBackups()` maps 503 `BACKUP_NOT_CONFIGURED` and 503 `BACKUP_UNAVAILABLE` to those codes, 401 to `UNAUTHORIZED`, a thrown fetch or 15 s timeout to `NETWORK`, a 200 body that is not `{ backups: [...] }` or has an entry with a missing or wrongly typed field to `SERVER_ERROR`, and 500 to `SERVER_ERROR`.
- AC-32: UI: `listBackups` failing with `BACKUP_NOT_CONFIGURED` shows `backups-error` `Backups aren't set up on the server yet.`; with `NETWORK` shows `Can't reach the server. Check your connection.`; with `UNAUTHORIZED` shows the passcode screen.
- AC-33: UI: restore failing with `UNKNOWN_BACKUP` shows `form-error` `That backup no longer exists.`, closes the confirmation, keeps the list and the hash `#/backup`, and leaves the held ledger and cache unchanged; failing with `NETWORK` shows the `NETWORK_ACTION` text.
- AC-34: A label containing `<b>x</b>` is shown as that exact text and creates no `b` element.

### Edge cases
- AC-35: An id with exactly 16 digits on each side is accepted by `restoreBackup` validation (reaches `get`); 17 on either side is rejected (AC-23).
- AC-36: Exactly 100 snapshots → `list` returns 100 and nothing is evicted; the 101st evicts exactly one (AC-8).
- AC-37: `listBackups` resolving after the user has navigated to `#/history` leaves the History screen unchanged (no backup rows appear anywhere).
- AC-38: Unicode descriptions and names (`Café ☕`, `Élodie`) appear in labels unchanged, and survive the backup store round trip.
- AC-39: Counts boundary: `backup-detail` reads `0 expenses, 0 payments` for (0, 0) and `1 expense, 1 payment` for (1, 1).
- AC-40: `npm test` passes; `npx tsc --noEmit` and `npm run build` exit 0; built CSS at most 16 kB.

## Supersedes (existing tests that may be changed or removed)
- `specs/dashboard-ui.md`: the Backup screen export/import (AC-28, AC-29, AC-30, AC-43, AC-44 and the backup-screen parts of any other AC), the `nav-backup` text `Backup`, the `back-link` on History and Backup, and the `SAVE_FAILED` message text.
- `specs/shared-storage.md`: import in sync mode (AC-68 and the import parts of AC-62/AC-64), and any check that the Backup screen shows export data.
- `specs/ui-clarity.md`: the dashboard dock, the History/Refresh/Backup row, and the dashboard test-id order (AC-3 order part, AC-19).
- Nothing else. Pure helpers in `src/ui/storage.ts` keep their tests.

## Out of scope
- Diffing two snapshots or showing what exactly changed beyond the label.
- Automatic restore, scheduled backups, or backups older than the last 100.
- Backups in local mode; export or import of files.
- Copying old data from before this change into the backup database (it starts empty).
- Icons in the tab bar; swipe navigation.
