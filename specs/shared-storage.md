# Spec: Shared storage (Vercel function + Upstash Redis), passcode, Go key

## Goal
Let Elgine and Celine use the same ledger from their own phones. A Vercel serverless endpoint keeps one ledger document in Upstash Redis, protected by one shared passcode. The existing phone UI loads from and saves to that endpoint (online-only), keeps a read-only copy in the browser for offline viewing, and the phone keyboard's Go/Enter key now submits the forms. This builds on `specs/ledger-core.md` and `specs/dashboard-ui.md`, which stay valid; where this spec adds to them, it says so.

## Interface Contract

### Tooling and layout
- TypeScript ES modules, Node >= 18 (global `Request`, `Response`, `fetch`, `AbortController`). Vite and happy-dom as before.
- **Test command:** `npm test`.
- `package.json` adds runtime dependency `@upstash/redis` and devDependency `@types/node`. `tsconfig.json` must include `src`, `server` and `api`. `npx tsc --noEmit` must pass.
- **Developer-owned:** `src/` (existing files plus new `src/ui/api.ts`, and changes to `src/ui/app.ts`, `src/ui/messages.ts`, `src/main.ts`), `server/handler.ts`, `server/redis-store.ts`, `api/ledger.ts`, `.env.example`, `DEPLOY.md`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json` (optional), `index.html`, `.gitignore`.
- **Tester-owned:** `tests/` only (existing files stay and must keep passing unchanged; new files such as `tests/server-handler.test.ts`, `tests/store-contract.test.ts`, `tests/ui-api-client.test.ts`, `tests/ui-app-sync.test.ts`, `tests/ui-enter.test.ts`). The tester writes their own in-memory `LedgerStore` fake inside `tests/`.
- No overlap between the two lists.
- DOM test files start with the same two `@vitest-environment` lines as in `specs/dashboard-ui.md`. Server and client-API test files run in plain Node.

### Part 1: Server

#### `server/handler.ts`
```ts
export interface StoredLedger { version: number; data: unknown }
export type CasResult = { ok: true; version: number } | { ok: false };
export interface LedgerStore {
  get(): Promise<StoredLedger | null>;
  // Writes `data` only if the stored version equals expectedVersion (null = nothing stored yet).
  // On success the new stored version is (expectedVersion ?? 0) + 1 and is returned.
  compareAndSet(expectedVersion: number | null, data: unknown): Promise<CasResult>;
}
export interface ServerDeps { store: LedgerStore; passcode: string | undefined }
export const MAX_BODY_BYTES = 2_000_000;
export const MAX_ATTEMPTS = 5;
export function handleRequest(request: Request, deps: ServerDeps): Promise<Response>;
```
`handleRequest` never throws and never rejects: every failure becomes a response. It uses `src/ledger.ts` for all ledger logic.

**Check order** (first failure wins, and later steps are not run):
1. Path: `new URL(request.url).pathname` must equal exactly `/api/ledger` (query string ignored; `/api/ledger/` and any other path → 404 `NOT_FOUND`).
2. Passcode config: `deps.passcode` must be a string of 12–100 characters, each a printable ASCII character (code 0x20–0x7E, spaces allowed). Otherwise 500 `SERVER_MISCONFIGURED` for every request, whatever headers it carries.
3. Auth: header `Authorization` must equal exactly `"Bearer " + deps.passcode` (case-sensitive, no trimming). Otherwise 401 `UNAUTHORIZED` with header `WWW-Authenticate: Bearer`. The comparison must be constant-time (not asserted by tests).
4. Method: only `GET` and `POST`. Anything else (including `HEAD`, `OPTIONS`, `PUT`, `DELETE`, `PATCH`) → 405 `METHOD_NOT_ALLOWED` with header `Allow: GET, POST`.
5. For `POST` only: read the body as text. If its UTF-8 byte length is greater than `MAX_BODY_BYTES` → 413 `PAYLOAD_TOO_LARGE`. Exactly `MAX_BODY_BYTES` bytes is accepted.
6. For `POST` only: the body must parse as JSON into a non-null, non-array object whose `action` is a string naming one of the seven actions below. Otherwise 400 `BAD_REQUEST`. For each action, the listed required properties must be **present** (the key exists in the JSON object; `null` counts as present). A missing required property → 400 `BAD_REQUEST`.
7. Store access (see below).

**Actions** (POST body shapes; extra properties are ignored):

| `action` | required properties | applies |
|---|---|---|
| `addPerson` | `name` | `ledger.addPerson(name)` |
| `addExpense` | `input` | `ledger.addExpense(input)` |
| `updateExpense` | `id`, `input` | `ledger.updateExpense(id, input)` |
| `deleteExpense` | `id` | `ledger.deleteExpense(id)` |
| `addSettlement` | `input` | `ledger.addSettlement(input)` |
| `deleteSettlement` | `id` | `ledger.deleteSettlement(id)` |
| `replace` | `data` | replaces the whole ledger (see below) |

The present values are passed to the ledger method untouched, so wrong types produce the ledger's own `LedgerError` codes (for example `"name": null` gives `INVALID_NAME`).

**Success response:** HTTP 200, JSON body `{ "version": <number>, "data": <ledger.toJSON()> }`, where `data` is exactly what is now stored.

**Error response:** JSON body exactly `{ "error": { "code": "<CODE>" } }` with no other fields (no messages, stack traces or secrets).

| status | code | when |
|---|---|---|
| 400 | `BAD_REQUEST` | step 6 |
| 401 | `UNAUTHORIZED` | step 3 |
| 404 | `NOT_FOUND` | step 1 |
| 405 | `METHOD_NOT_ALLOWED` | step 4 |
| 409 | `CONFLICT` | all `MAX_ATTEMPTS` attempts lost a write race |
| 413 | `PAYLOAD_TOO_LARGE` | step 5 |
| 422 | a `LedgerErrorCode`, or `MISSING_MEMBERS` | the ledger rejected the action, or `replace` data lacks Elgine or Celine |
| 500 | `SERVER_MISCONFIGURED` | step 2 |
| 500 | `STORED_DATA_INVALID` | stored data fails `Ledger.fromJSON`, or lacks a person named Elgine or Celine (case-insensitive) |
| 500 | `SERVER_ERROR` | any other unexpected exception |
| 503 | `STORE_UNAVAILABLE` | `store.get` or `store.compareAndSet` throws or rejects |

**Headers on every response:** `Cache-Control: no-store` and `Content-Type` starting with `application/json`. No response body may contain the passcode.

**Store access (step 7)**
- Seed ledger: a new `Ledger` with `addPerson("Elgine")` (p1) then `addPerson("Celine")` (p2).
- Up to `MAX_ATTEMPTS` attempts. Each attempt starts with one `store.get()`:
  - **GET request**
    - Stored document exists: validate it (`STORED_DATA_INVALID` if bad) and return it as the success response with the stored version. Nothing is written.
    - Nothing stored: `compareAndSet(null, seed.toJSON())`. On success return `{version: 1, data}`. If it reports `{ok:false}`, start the next attempt.
  - **POST request, any action except `replace`**
    - Nothing stored: first `compareAndSet(null, seed.toJSON())`. If that fails, start the next attempt. Seeding persists even if the action then fails.
    - Stored document: `Ledger.fromJSON(stored.data)` plus the members check (`STORED_DATA_INVALID` if bad).
    - Apply the action. A `LedgerError` becomes 422 with its code and nothing is written.
    - On success call `compareAndSet(<version read>, ledger.toJSON())`. If `{ok:true}`, return the success response with the version the store returned. If `{ok:false}`, start the next attempt (the action is re-applied to freshly read data).
  - **POST `replace`:** `Ledger.fromJSON(data)` failing → 422 `INVALID_DATA`. No person named Elgine or Celine (case-insensitive) → 422 `MISSING_MEMBERS`. These are checked before touching the store. Then `compareAndSet(<version read or null>, parsed.toJSON())` (the stored data is not validated for `replace`, so a corrupted store can be repaired). `{ok:false}` → next attempt.
- After `MAX_ATTEMPTS` attempts without success → 409 `CONFLICT`.
- A failed request (any non-200) never changes the stored version, except the persisted seeding noted above.
- Requests that fail steps 1–6 never call the store at all.

#### `server/redis-store.ts`
```ts
export interface RedisLike { /* the subset of @upstash/redis used */ }
export function createRedisStore(redis: Redis /* from @upstash/redis */, key?: string): LedgerStore;
```
- Default key `"ingin-budget:ledger"`. The document is kept as one Redis hash (or equivalent single key) holding `version` and the JSON text of `data`.
- `compareAndSet` must be **atomic** on the Redis side (for example a Lua script run with `EVAL`, because Upstash's REST API has no `WATCH`). Two simultaneous writers with the same expected version: exactly one succeeds.
- `get` returns `null` when the key doesn't exist. Data round-trips through JSON (including Unicode).
- It conforms to the `LedgerStore` contract above, including the version arithmetic.

#### `api/ledger.ts`
- The Vercel function entry. It builds `createRedisStore(new Redis({ url, token }))` using the first defined of `UPSTASH_REDIS_REST_URL` / `KV_REST_API_URL` and `UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_TOKEN`. It passes `process.env.APP_PASSCODE` as the passcode, and delegates **everything** to `handleRequest`. It contains no other logic.
- If the Redis variables are missing, it still responds through `handleRequest` using a store whose methods throw, so the response is 503 `STORE_UNAVAILABLE` (after auth).
- It uses Vercel's Web-standard handler format for Node functions. `DEPLOY.md` states the format used.

#### `.env.example` and `DEPLOY.md`
- `.env.example` lists `APP_PASSCODE`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` with placeholder values and no real secrets.
- `DEPLOY.md` gives the step-by-step setup for a person who has not done it before: create the Upstash Redis through the Vercel Marketplace, set `APP_PASSCODE` (12–100 printable ASCII characters, long passphrase recommended), deploy, first-run check, and how to rotate the passcode.

### Part 2: Client API (`src/ui/api.ts`)
```ts
export const PASSCODE_KEY = "ingin-budget:passcode";
export const CACHE_KEY = "ingin-budget:cache:v1";
export type ApiAction =
  | { action: "addPerson"; name: string }
  | { action: "addExpense"; input: ExpenseInput }
  | { action: "updateExpense"; id: string; input: ExpenseInput }
  | { action: "deleteExpense"; id: string }
  | { action: "addSettlement"; input: SettlementInput }
  | { action: "deleteSettlement"; id: string }
  | { action: "replace"; data: unknown };
export type ApiErrorCode = "UNAUTHORIZED" | "NETWORK" | "SERVER_ERROR" | LedgerErrorCode | "MISSING_MEMBERS";
export type ApiResult = { ok: true; version: number; ledger: Ledger } | { ok: false; code: ApiErrorCode };
export interface Api {
  hasPasscode(): boolean;
  setPasscode(passcode: string): void;
  clearPasscode(): void;
  load(): Promise<ApiResult>;
  act(action: ApiAction): Promise<ApiResult>;
}
export function isValidPasscode(passcode: string): boolean; // 12-100 chars, each 0x20-0x7E
export function createApi(opts: { fetch: typeof fetch; passcodeStore: KeyValueStore; baseUrl?: string }): Api;
```
- `setPasscode` stores the string under `PASSCODE_KEY` in `passcodeStore`; `hasPasscode` is true when a non-empty string is stored there; `clearPasscode` removes the key. `setPasscode` does not validate.
- `load()` calls `opts.fetch(baseUrl + "/api/ledger", { method: "GET", headers: { Authorization: "Bearer " + passcode }, signal })`. `act(a)` calls the same URL with `{ method: "POST", headers: { Authorization: "Bearer " + passcode, "Content-Type": "application/json" }, body: JSON.stringify(a), signal }`. `headers` is a plain object. `baseUrl` defaults to `""`.
- If no passcode is stored, both resolve `{ ok: false, code: "UNAUTHORIZED" }` without calling fetch.
- **Result mapping:**
  - HTTP 200 with JSON `{version: number, data}` where `Ledger.fromJSON(data)` succeeds and the ledger has people named Elgine and Celine → `{ ok: true, version, ledger }`. Any other 200 (bad JSON, missing or non-number `version`, bad data, missing members) → `SERVER_ERROR`.
  - 401 → `UNAUTHORIZED`.
  - 422 with a JSON body whose `error.code` is a `LedgerErrorCode` or `MISSING_MEMBERS` → that code. Any other 422 → `SERVER_ERROR`.
  - Every other status (400, 404, 405, 409, 413, 500, 503 and so on) → `SERVER_ERROR`.
  - `fetch` throwing or rejecting → `NETWORK`.
- **Timeout:** each request carries an `AbortSignal` that aborts after 15000 ms; an aborted request resolves `NETWORK`. At 14999 ms it is still pending.
- Neither method ever throws or rejects. The passcode is never logged or written anywhere except `passcodeStore`.

### Part 3: App changes (`src/ui/app.ts`, `src/ui/messages.ts`, `src/main.ts`)

#### `mountApp` signature
`mountApp(root, deps: { store: KeyValueStore; now: () => Date; api?: Api })`.
- **Local mode (`deps.api` undefined):** behaves exactly as in `specs/dashboard-ui.md`. All existing tests pass unchanged. The only addition is the Go key (Part 4).
- **Sync mode (`deps.api` provided):** as described below. In sync mode `deps.store` is used **only** for the cache under `CACHE_KEY`; the key `STORAGE_KEY` is never read, written or removed, and the corrupt-storage screen and the `save-error` banner never appear.
- `src/main.ts` passes `api: createApi({ fetch: window.fetch.bind(window), passcodeStore: window.localStorage })` when `import.meta.env.PROD` is true or `import.meta.env.VITE_USE_API === "1"`; otherwise it mounts in local mode (so `npm run dev` works with no server).

#### New messages (`messageFor`; `MessageCode` gains these 5 codes, the existing 22 are unchanged)
| code | message |
|---|---|
| UNAUTHORIZED | `Wrong passcode.` |
| NETWORK | `Can't reach the server. Check your connection.` |
| NETWORK_ACTION | `Can't reach the server. It may not have saved, so check History before trying again.` |
| SERVER_ERROR | `Something went wrong on the server. Try again.` |
| OFFLINE | `Offline. Showing last synced data.` |

#### New test ids (sync mode)
- `passcode-screen`, `passcode-input` (`<input type="password">`), `passcode-submit` (`<button>`), `passcode-error`.
- `loading` (text `Loading...`, three ASCII dots).
- `load-error` (text `messageFor(code)`), `load-retry` (`<button>`).
- `sync-banner` (text `messageFor("OFFLINE")`).
- `sync-refresh` (`<button>` on the dashboard).
- `lock-button` (`<button>` on the Backup screen).

#### Sync-mode behavior
**Startup.** On mount:
1. If `!api.hasPasscode()`: render the passcode screen only. Do not call `load`.
2. Otherwise read the cache. A valid cache is a string under `CACHE_KEY` that parses as JSON `{version: number, data}` where `Ledger.fromJSON(data)` succeeds and has Elgine and Celine. Any invalid or missing cache is treated as absent and never shown as an error.
   - Valid cache: render the current route synchronously from the cached ledger.
   - No valid cache: render `loading` synchronously.
3. Call `api.load()` (at most one `load` in flight at a time; extra triggers while one is in flight are ignored).

**Passcode screen.** It replaces every route.
- Clicking `passcode-submit` (or Enter in `passcode-input`) with a value that fails `isValidPasscode` shows `passcode-error` with `messageFor("UNAUTHORIZED")` and makes no api calls.
- Otherwise it calls `api.setPasscode(value)` then `api.load()`.
  - `ok`: render the current route (cache and ledger updated as below).
  - `UNAUTHORIZED`: call `api.clearPasscode()` and show `passcode-error` with the `UNAUTHORIZED` message.
  - Any other failure: render as a load failure (below).
- If a `load` or `act` returns `UNAUTHORIZED` at any time, the app calls `api.clearPasscode()` and shows the passcode screen with `passcode-error` set to the `UNAUTHORIZED` message. After a later successful submit, the current route (the hash is unchanged) is rendered fresh.

**Applying a response.** A successful `load` or `act` result is applied only if `result.version >= currentVersion` (the highest version applied so far, or the cached version, or 0). A lower version is ignored entirely. When applied:
- The in-memory ledger is replaced by `result.ledger`.
- `CACHE_KEY` is written with `JSON.stringify({ version, data: ledger.toJSON() })`. If `setItem` throws, ignore it silently.
- `sync-banner` is removed.

**Re-render after a `load`.**
- On the dashboard, breakdown, history and backup routes, re-render the current route (expanded cards stay expanded, as for a same-route `hashchange`).
- On form routes (`#/expense/new`, `#/expense/<id>/edit`, `#/payment/new`) do **not** re-render, so typed text is never lost. The new ledger is used by the next submit.
- If the screen was `loading` or `load-error`, render the current route.

**Load failure.**
- With a valid ledger already shown (cache or earlier load): keep it, and show `sync-banner` on **every** screen until a later successful load or action. This applies to `NETWORK` and `SERVER_ERROR`.
- With nothing to show: render `load-error` with `messageFor(code)` (for `NETWORK` that is the `NETWORK` message) and a `load-retry` button that calls `api.load()` again.

**Refresh triggers.** Besides startup: clicking `sync-refresh`; and the `visibilitychange` event on `document` when `document.visibilityState === "visible"`. No other triggers (no polling).

**Mutations.** The seven user actions send these `api.act` calls with the values the user entered (client-side checks such as `parseAmount` and the error order stay exactly as in the dashboard spec and run first; if they fail, no `act` call is made):

| user action | `act` argument | on success navigates to |
|---|---|---|
| new expense | `{action:"addExpense", input}` | `#/` |
| edit expense | `{action:"updateExpense", id, input}` | `#/history` |
| delete expense (confirm yes) | `{action:"deleteExpense", id}` | stays on history |
| payment | `{action:"addSettlement", input:{from,to,amountCents,date,note}}` | `#/` |
| delete payment (confirm yes) | `{action:"deleteSettlement", id}` | stays on history |
| add person (expense form) | `{action:"addPerson", name}` | stays on the form |
| import (confirm yes) | `{action:"replace", data: parsed.toJSON()}` | `#/` |

- `input` for expenses is `{description, amountCents, paidBy, date, split, receiptUrl}` with description, date and receipt as typed (receipt `""` stays `""`), `split` as `{type:"equal", participants: <checked ids in listPeople order>}` or `{type:"exact", shares: <non-blank shares by id>}`. `name` and `note` are passed as typed (untrimmed).
- On success the server's ledger replaces the local one (the UI always shows the server's version of the data, even if it contains changes from the other phone), the cache is updated, and the navigation in the table happens. After add person, the new person (found by name via `findPersonByName`) is added to the form's controls exactly as in the dashboard spec.
- On failure the app navigates nowhere, keeps all typed values, and shows `form-error` with `messageFor(code)`, except `NETWORK` which uses `messageFor("NETWORK_ACTION")`. On `UNAUTHORIZED` it shows the passcode screen instead. A failed history delete leaves the row in place with the confirmation closed. Nothing is written to the cache on failure.
- **In-flight rule:** while an `act` is pending, its button is `disabled` (`form-submit`, `add-person-submit`, `history-confirm-yes-<id>`, `import-confirm-yes`) and clicking or pressing Enter does not send a second request. The button is re-enabled when the call fails. A new request is never sent twice for one user action.
- If `unmount()` is called while a request is pending, the eventual result changes nothing (no DOM writes, no cache write, no errors).
- Export on the Backup screen shows the currently held ledger.
- **`lock-button`** (Backup screen): calls `api.clearPasscode()`, removes `CACHE_KEY`, and shows the passcode screen.

### Part 4: Go/Enter key (both modes)
- `keydown` handlers (not `<form>` elements) on these inputs. For an event with `key === "Enter"` and `isComposing !== true`, the handler calls `event.preventDefault()` and does exactly what clicking the associated button does:
  - `field-description`, `field-amount`, `field-receipt` and every `field-share-<id>` on the expense form → `form-submit`.
  - `field-amount` and `field-note` on the payment form → `form-submit`.
  - `add-person-name` → `add-person-submit` (it does **not** submit the expense).
  - `passcode-input` → `passcode-submit`.
- No handler on `<select>`, checkboxes, `type="date"` inputs, `import-text` (a textarea, Enter inserts a newline) or `import-file`. Other keys do nothing.
- Each of the inputs above has the attribute `enterkeyhint="go"` so phone keyboards show a Go key.
- Pressing Enter when the button is disabled (request in flight) does nothing.

## Acceptance Criteria

Server tests use an in-memory `LedgerStore` fake written by the tester (with call counters), passcode `"correct-horse-battery"` (21 characters), and `new Request("https://example.test/api/ledger", { method, headers, body })`. "Authed" means `Authorization: Bearer correct-horse-battery`. "Valid expense input" means `{description:"Dinner", amountCents:4550, paidBy:"p1", date:"2024-03-15", split:{type:"equal", participants:["p1","p2"]}}`.

### Correct behavior: server
- AC-1: Authed `GET` on an empty store returns 200 with `{version:1, data}`; `Ledger.fromJSON(data).listPeople()` equals `[{id:"p1",name:"Elgine"},{id:"p2",name:"Celine"}]`, and the store now holds version 1 with that data.
- AC-2: A second authed `GET` returns 200 with the same body and the store's version stays 1 (only one successful write ever happened).
- AC-3: Authed `POST {action:"addExpense", input: <valid>}` after AC-1 returns 200, `version:2`, and data in which `getExpense("e1").shares` is `{p1:2275,p2:2275}`. A following `GET` returns the identical body.
- AC-4: The same `POST` on a completely empty store returns 200 with `version:2` (seed was written as version 1, then the action applied), people p1/p2 exist and the expense is `e1`.
- AC-5 (all seven actions, model-based): through POSTs run `addPerson "Bob"`, `addExpense` (valid), `addExpense` (5000 by p1, exact `{p3:5000}`), `updateExpense e1` (amount 6000), `addSettlement` (p2→p1, 1000, 2024-03-16), `deleteSettlement s1`, `deleteExpense e2`. Every call returns 200, versions go 2,3,4,5,6,7,8 in order (starting from an empty store), and the final data deep-equals the `toJSON()` of a local `Ledger` driven with the same seed and the same seven calls.
- AC-6: `POST {action:"replace", data: D}` where D is a valid ledger JSON containing Elgine, Celine, Bob and one expense returns 200, version = previous + 1, body `data` deep-equal to `Ledger.fromJSON(D).toJSON()`; a following `GET` returns it. After the replace a `POST addPerson "Zed"` gets the id that continues D's counter.
- AC-7 (race retried): the store fake is wrapped so that just before the first `compareAndSet` of a request, a different writer saves an extra expense and that first call returns `{ok:false}`. The request still returns 200; the final data contains both the other writer's expense (`e1`) and this request's expense (`e2`); the version equals the starting version + 2.
- AC-8 (ledger errors → 422): each returns status 422, body exactly `{error:{code}}`, and leaves the version unchanged:
  - `addExpense` with `amountCents:0` → `INVALID_AMOUNT`.
  - `deleteExpense "e99"` → `UNKNOWN_EXPENSE`.
  - `addPerson "elgine"` → `DUPLICATE_NAME`.
  - An `addSettlement` of 5000 p2→p1 with nothing owed → `OVERPAYMENT`.
- AC-9: A query string is ignored: `/api/ledger?x=1` is handled like `/api/ledger`. `addPerson` with `"Céline 💕"` returns that exact name and survives a following `GET`.
- AC-10: Every response in AC-1..AC-9 (200 and 422) has `Cache-Control: no-store` and a `Content-Type` starting with `application/json`.

### Invalid input / error behavior: server
- AC-11 (auth): each of these returns 401 `{error:{code:"UNAUTHORIZED"}}` with header `WWW-Authenticate: Bearer`, and the store's `get` and `compareAndSet` are never called: no header; `Bearer wrong-passcode-123`; `Basic correct-horse-battery`; `bearer correct-horse-battery`; `Bearer correct-horse-battery ` (trailing space); `Bearer`; `Correct-horse-battery` as the passcode (wrong case).
- AC-12 (config): with `passcode` set to `undefined`, `""`, an 11-character string, a 101-character string, or `"pässcode-long-enough"` (non-ASCII), every request (even with a matching `Bearer` header) returns 500 `SERVER_MISCONFIGURED` and the store is never called.
- AC-13: Paths `/api/other`, `/api/ledger/x`, `/api/ledger/` and `/` return 404 `NOT_FOUND`.
- AC-14: With valid auth, `PUT`, `DELETE`, `PATCH`, `HEAD` and `OPTIONS` return 405 `METHOD_NOT_ALLOWED` with header `Allow: GET, POST`. With no auth they return 401 (auth is checked before the method).
- AC-15 (bad POST bodies → 400 `BAD_REQUEST`, store never called): empty body; `not json`; `[]`; `null`; `"x"`; `{}`; `{"action":5}`; `{"action":"nope"}`; `{"action":"addPerson"}`; `{"action":"addExpense"}`; `{"action":"updateExpense","id":"e1"}`; `{"action":"updateExpense","input":{}}`; `{"action":"deleteExpense"}`; `{"action":"addSettlement"}`; `{"action":"deleteSettlement"}`; `{"action":"replace"}`.
- AC-16: Present-but-wrong values reach the ledger: `{"action":"addPerson","name":null}` → 422 `INVALID_NAME`; `{"action":"addExpense","input":null}` → 422 `INVALID_DESCRIPTION`; `{"action":"deleteExpense","id":5}` → 422 `UNKNOWN_EXPENSE`.
- AC-17: `replace` with `data` equal to `{}`, `{"version":2}`, `null`, or a valid ledger that has only Bob (no Elgine/Celine): the first three return 422 `INVALID_DATA`, the last 422 `MISSING_MEMBERS`; the store is unchanged each time.
- AC-18: Stored document with version 5 and garbage data (and, separately, a valid ledger with only Elgine): `GET` and every non-`replace` `POST` return 500 `STORED_DATA_INVALID`, and the store still holds exactly the same version-5 data afterwards. A `replace` with a valid ledger on that store succeeds (200, version 6).
- AC-19: When `store.get` throws (and, separately, when `compareAndSet` rejects), both `GET` and `POST addExpense` return 503 `{error:{code:"STORE_UNAVAILABLE"}}`; the body contains nothing else and no error text.
- AC-20 (attempts): a store where every `compareAndSet` on existing data returns `{ok:false}`: a valid `POST` returns 409 `CONFLICT`, `get` was called 5 times and `compareAndSet` 5 times, and the stored data is unchanged. When the first 4 calls fail and the 5th works: 200.
- AC-21 (seeding persistence): an invalid-but-authorized action on an empty store (for example `addExpense` with `amountCents:0`) returns 422 and the store holds the seed at version 1. `GET` never writes when data exists (no `compareAndSet` calls).
- AC-22: No response body in AC-8, AC-11..AC-20 contains the passcode string.

### Edge cases: server
- AC-23 (passcode length): 12-character and 100-character passcodes (with a matching `Bearer` header) are accepted (200); 11 and 101 are rejected with 500 `SERVER_MISCONFIGURED`. A passcode containing spaces and symbols (`"my pass phrase! #1"`) works when the header matches exactly.
- AC-24 (body size): a POST `deleteExpense` body padded with a long `id` string to exactly 2,000,000 UTF-8 bytes returns 422 `UNKNOWN_EXPENSE` (processed); 2,000,001 bytes returns 413 `PAYLOAD_TOO_LARGE` and the store is untouched. A body of 1,000,001 `é` characters (2,000,002 bytes) also returns 413.
- AC-25 (versions): a store already holding a valid ledger at version 41: a successful POST returns version 42, a failed POST leaves 42 untouched, a `GET` returns 42.

### Store contract (run against the tester's fake; also run against Redis when `RUN_REDIS_TESTS=1` and the Upstash env variables are set, with a random test key prefix and cleanup, skipped otherwise)
- AC-26: `get()` on an empty store → `null`. `compareAndSet(null, d1)` → `{ok:true, version:1}`; then `get()` → `{version:1, data:d1}` (deep-equal).
- AC-27: `compareAndSet(null, d2)` again → `{ok:false}` and `get()` is unchanged.
- AC-28: `compareAndSet(1, d2)` → `{ok:true, version:2}`; `compareAndSet(1, d3)` → `{ok:false}`; `compareAndSet(2, d3)` → `{ok:true, version:3}`.
- AC-29: Data round-trips deep-equal, including `"Céline 💕"` and nested arrays/objects.
- AC-30: Ten simultaneous `compareAndSet(null, …)` calls: exactly one returns `ok:true`.

### Correct behavior: client API (`src/ui/api.ts`, fake `fetch`, in-memory `passcodeStore`)
- AC-31: `hasPasscode()` is false at first; after `setPasscode("correct-horse-battery")` it is true and `passcodeStore.getItem("ingin-budget:passcode")` equals that string; after `clearPasscode()` it is false and the key is gone.
- AC-32: `isValidPasscode`: `"correct-horse-battery"` and a string of exactly 12 and exactly 100 printable-ASCII characters are valid; 11 characters, 101 characters, `""`, and strings containing `é`, `💕`, a tab or a newline are invalid; a 12-character string containing spaces is valid.
- AC-33: With a passcode set, `load()` calls the fake fetch exactly once with URL `/api/ledger`, `method:"GET"`, `headers.Authorization === "Bearer correct-horse-battery"`, and an `AbortSignal`. A 200 response `{version:3, data}` yields `{ok:true, version:3, ledger}` with `ledger.toJSON()` deep-equal to `data`.
- AC-34: `act(a)` calls fetch once with `method:"POST"`, the same Authorization, `headers["Content-Type"] === "application/json"` and `body === JSON.stringify(a)`; it returns the mapped result like `load`.
- AC-35: With `baseUrl: "https://x.test"` the URL is `https://x.test/api/ledger`.

### Invalid input / error behavior: client API
- AC-36: Mapping: 401 → `UNAUTHORIZED`; 422 `{error:{code:"OVERPAYMENT"}}` → `OVERPAYMENT`; 422 `MISSING_MEMBERS` → `MISSING_MEMBERS`; 422 with code `"WAT"` or a non-JSON body → `SERVER_ERROR`; statuses 400, 404, 405, 409, 413, 500, 503 → `SERVER_ERROR`.
- AC-37: A 200 whose body is not JSON, lacks `version`, has a non-number `version`, has `data` that fails `Ledger.fromJSON`, or has a valid ledger lacking Celine → `{ok:false, code:"SERVER_ERROR"}`.
- AC-38: When `fetch` throws synchronously or rejects (`TypeError`), the result is `{ok:false, code:"NETWORK"}`; the methods never reject.
- AC-39: With fake timers, a fetch that never settles: at 14999 ms the promise is still pending; at 15000 ms the result is `NETWORK` and the signal passed to fetch is aborted.
- AC-40: With no passcode stored, `load()` and `act(...)` resolve `{ok:false, code:"UNAUTHORIZED"}` and fetch is not called.

### Correct behavior: app in sync mode (fake `Api` with controllable promises, fake store, `now = () => new Date(2024, 2, 15, 10, 0)`)
The fake Api records every call. "Server ledger" means the ledger returned by the fake.
- AC-41: No passcode: `passcode-screen` is shown, no person cards exist, and `api.load` was not called.
- AC-42: In the passcode screen, entering `correct-horse-battery` and clicking `passcode-submit` calls `setPasscode("correct-horse-battery")` and then `load()`; when `load` resolves ok, the dashboard shows with the server ledger's balances, `passcode-screen` is gone and `CACHE_KEY` holds `{version, data}`.
- AC-43: Passcode present, no cache: `loading` (text `Loading...`) is shown immediately, then the dashboard after `load` resolves.
- AC-44: Passcode present and a valid cache: the dashboard (with cached balances) is rendered **synchronously** at mount with no `loading`. When `load` then resolves with a newer ledger, the dashboard shows the new balances. A card expanded before the response is still expanded afterwards.
- AC-45: Responses on form routes: at `#/expense/new` with `field-description` typed as `Taxi`, a `load` resolving with a newer ledger leaves `field-description` at `Taxi` (no re-render); the later submit sends `act` calls built from the form values.
- AC-46: `sync-refresh` on the dashboard calls `load()`; clicking it again while the first is pending makes no second call.
- AC-47: A `visibilitychange` event on `document` with `visibilityState === "visible"` triggers one `load`; with `"hidden"` none.
- AC-48 (mutation table): for each of the seven user actions in the table, driving the form/button flow with a fake that resolves `{ok:true, version:n, ledger: L}` where `L` also contains an expense added by the "other phone": `api.act` received exactly the argument shown in the table (use `toEqual`), then the UI shows data from `L` (not what the client expected), the cache holds `L`, and the hash is the listed destination.
- AC-49: Add person in sync mode: after `act` resolves ok, the new person's option exists in `field-paid-by` and their unchecked participant checkbox exists; the description and other typed values are kept and `add-person-name` is cleared.
- AC-50: `lock-button` calls `clearPasscode()`, removes `CACHE_KEY`, and shows the passcode screen.
- AC-51: Local mode is unchanged: `mountApp(root, {store, now})` without `api` behaves as before (the previous 258 tests pass unchanged).
- AC-52: In sync mode `STORAGE_KEY` is never touched: a value preset there (even invalid JSON) is byte-identical after mount and after a successful action, and no `storage-error` screen appears. No `save-error` appears even when `store.setItem` throws, and actions still succeed.

### Invalid input / error behavior: app in sync mode
- AC-53: Passcode screen: values `""`, an 11-character string and `"pässcode-long-enough"` show `passcode-error` with `Wrong passcode.` and cause no `setPasscode` or `load` call.
- AC-54: `load` returning `UNAUTHORIZED` after entering a passcode: `clearPasscode()` called and `passcode-error` reads `Wrong passcode.`. With a stored passcode rejected at startup the passcode screen shows with the same error and the cached data is not shown.
- AC-55: `load` failing with `NETWORK` or `SERVER_ERROR` when a valid cache was shown: the cached dashboard stays, `sync-banner` reads `Offline. Showing last synced data.` on the dashboard **and** after navigating to `#/history`, `#/backup` and a breakdown. After `sync-refresh` succeeds the banner is gone everywhere.
- AC-56: `load` failing with no cache: `load-error` shows `Can't reach the server. Check your connection.` (for `NETWORK`) or `Something went wrong on the server. Try again.` (for `SERVER_ERROR`); `load-retry` calls `load` again and on success shows the dashboard.
- AC-57: An invalid cache (garbage text, `{"version":"x"}`, valid shape with data failing `fromJSON`, ledger lacking Celine) is ignored: `loading` is shown, no error.
- AC-58: A stale response is ignored: with ledger version 3 applied (via a successful `act`), a pending `load` that then resolves with version 2 changes neither the UI nor the cache.
- AC-59: `act` failing with a ledger code (for example `OVERPAYMENT` from the payment form): `form-error` shows `That would make payments exceed what's owed.`, the hash is unchanged, typed values are kept, nothing was written to `CACHE_KEY`.
- AC-60: `act` failing with `NETWORK`: `form-error` reads `Can't reach the server. It may not have saved, so check History before trying again.` With `SERVER_ERROR`: `Something went wrong on the server. Try again.` Typed values kept, no navigation, no cache write; the submit button is enabled again.
- AC-61: `act` returning `UNAUTHORIZED` shows the passcode screen with `Wrong passcode.` and `clearPasscode()` was called; after a successful passcode entry the same hash is rendered (for `#/payment/new` the payment form is present).
- AC-62: A failed history delete (any failure code) leaves the row in place, closes the confirmation and shows `form-error`.
- AC-63: Client-side validation runs first: with amount `""`, `form-submit` shows `Enter an amount.` and `act` is not called. The same for an invalid `parseAmount` value on the payment form and for blank exact shares.
- AC-64 (in flight): while the `act` promise is pending, `form-submit` is `disabled`; a second click and an Enter keydown produce no second `act` call; after the promise resolves with a failure, the button is enabled again. The same holds for `add-person-submit` and `import-confirm-yes` (after a failed import the confirmation stays open with the button enabled), and for `history-confirm-yes-<id>` while pending; after a failed history delete the confirmation closes instead (AC-62), so there is no button left to re-enable.
- AC-65: `unmount()` while `load` or `act` is pending: the later resolution does not throw, writes nothing to `root`, and does not write `CACHE_KEY`.

### Edge cases: app in sync mode
- AC-66: Two overlapping triggers: a `visibilitychange` while a `load` is pending does not start another.
- AC-67: Cache write failure: with `store.setItem` throwing, a successful `load` still renders the dashboard with no error text.
- AC-68: Import in sync mode: bad JSON, `{"version":2}` and a ledger with only Bob show the same `form-error` messages as before and make no `act` call; a valid backup shows `import-confirm` first and calls `act({action:"replace", data})` only after `import-confirm-yes`; `import-confirm-no` makes no call.

### Go/Enter key (run in local mode unless noted)
- AC-69: On `#/expense/new` with a valid filled form, dispatching `new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true})` on `field-description`, `field-amount`, `field-receipt` (each in a separate test) saves the expense exactly like clicking `form-submit` (hash `#/`, expense stored). In exact split mode, Enter on `field-share-<id>` does the same. The event's `defaultPrevented` is true.
- AC-70: On `#/payment/new` with a valid prefilled form, Enter on `field-amount` and on `field-note` submits like `form-submit`.
- AC-71: Enter on `add-person-name` with `Bob` typed adds Bob (option appears, field cleared) and does **not** save the expense (hash unchanged, no expense stored).
- AC-72: Enter in `passcode-input` submits the passcode exactly like `passcode-submit` (sync mode).
- AC-73: Enter with a validation problem (empty amount) shows the same `form-error` as clicking.
- AC-74: Nothing happens (no submit, `defaultPrevented` false) for: Enter with `isComposing: true`; keys `"a"`, `"Tab"`, `"Escape"`; Enter on `field-paid-by`, `field-split-type`, a participant checkbox, `field-date`, `import-text`.
- AC-75: `field-description`, `field-amount`, `field-receipt`, `field-share-<id>`, `field-note`, `add-person-name` and `passcode-input` each have attribute `enterkeyhint="go"`.

### Messages
- AC-76: `messageFor` returns exactly the five new strings in the table above, and the original 22 strings are unchanged.

### Build and deployment checks (verified by test-reviewer by running commands, not by the tester)
- B-1: `npm run build` exits 0 and produces `dist/index.html`.
- B-2: `npx tsc --noEmit` exits 0 and covers `src`, `server` and `api`.
- B-3: `grep -ri "APP_PASSCODE\|UPSTASH\|KV_REST" dist/` finds nothing, and nothing under `src/` imports from `server/` or `@upstash/redis`.
- B-4: `api/ledger.ts` contains no ledger or auth logic beyond building deps and calling `handleRequest`; `.env.example` and `DEPLOY.md` exist and `.env.example` contains no real secret.
- B-5: All earlier tests (the 258 in `ledger.test.ts`, `ui-pure.test.ts`, `ui-app.test.ts`) pass unchanged.
- B-6 (by the user, after deploy): with two phones and the passcode, an expense added on phone A appears on phone B after reopening the app; a wrong passcode is rejected; the Upstash store contract tests pass when run once with `RUN_REDIS_TESTS=1`.

## Out of scope
- Offline editing or a queue of unsent changes (changes need a connection; reading works from the cached copy).
- Real-time push or polling; the other phone's changes appear when the app is opened, refreshed with `sync-refresh`, or brought back to the foreground.
- Separate user accounts, password reset, rate limiting or lockout after failed passcode attempts (a long passphrase is the protection). Anyone who knows the passcode has full access.
- Idempotency keys: if a request is applied by the server but the response is lost, the user sees the NETWORK_ACTION message and must check History before retrying.
- Migrating existing browser-only data (starting fresh was chosen; the old `STORAGE_KEY` data is left untouched in that browser and Export/Import still works for manual moves).
- Receipt image upload, renaming or deleting people, editing payments, other currencies, real Redis calls inside the default `npm test` run.
