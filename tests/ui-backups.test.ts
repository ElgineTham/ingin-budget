// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach } from "vitest";
import {
  CACHE_KEY,
  FakeApi,
  A,
  A1,
  ok,
  fail,
  settle,
  boot,
  mountSync,
  cleanupSync,
  readCache,
  cacheWrites,
  fireVisibility,
  isDisabled,
  memStore,
  mount,
  q,
  must,
  text,
  click,
  go,
  hash,
  plain,
  withOther,
  PASS,
} from "./sync-helpers";

afterEach(cleanupSync);

const MSG = {
  NETWORK: "Can't reach the server. Check your connection.",
  NETWORK_ACTION: "Can't reach the server. It may not have saved, so check History before trying again.",
  NOT_CONFIGURED: "Backups aren't set up on the server yet.",
  UNAVAILABLE: "Can't reach the backup database. Try again.",
  UNKNOWN: "That backup no longer exists.",
};
const EXPLAIN = "A copy is saved after every change. The last 100 are kept.";
const QUESTION = "Replace the shared ledger with this backup? You can undo it by restoring a newer one.";

function m(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    savedAt: "2024-03-15T14:07:00.000Z",
    version: 2,
    label: 'Added "Groceries"',
    expenseCount: 1,
    paymentCount: 0,
    ...over,
  };
}
const ID1 = "1710511620000-2";
const ID2 = "1710400000000-1";
const TWO = () => [
  m(ID1),
  m(ID2, { savedAt: "2024-03-14T07:06:40.000Z", version: 1, label: "Started fresh", expenseCount: 3, paymentCount: 1 }),
];
const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

async function onBackups(api: FakeApi, backups: unknown[] | null = TWO(), ledger = A1()) {
  const r = await boot(api, ledger, "#/backup");
  if (backups) {
    api.resolveList({ ok: true, backups });
    await settle();
  }
  return r;
}
function within(rowId: string, child: string): HTMLElement | null {
  return must(rowId).querySelector(`[data-testid="${child}"]`);
}

describe("backups screen: list rendering (sync mode)", () => {
  it("AC-16: title, explain text, rows in returned order with time, label, detail and restore", async () => {
    const api = new FakeApi();
    await onBackups(api);
    expect(document.querySelector("h1")!.textContent!.trim()).toBe("Backups");
    expect(text("backups-explain")).toBe(EXPLAIN);
    const rows = Array.from(document.querySelectorAll('[data-testid^="backup-row-"]')).map((e) => e.getAttribute("data-testid"));
    expect(rows).toEqual([`backup-row-${ID1}`, `backup-row-${ID2}`]);
    expect(text(`backup-label-${ID1}`)).toBe('Added "Groceries"');
    expect(text(`backup-label-${ID2}`)).toBe("Started fresh");
    expect(text(`backup-detail-${ID1}`)).toBe("1 expense, 0 payments");
    expect(text(`backup-detail-${ID2}`)).toBe("3 expenses, 1 payment");
    expect(text(`backup-time-${ID1}`)).toBe(fmt("2024-03-15T14:07:00.000Z"));
    expect(text(`backup-time-${ID2}`)).toBe(fmt("2024-03-14T07:06:40.000Z"));
    for (const id of [ID1, ID2]) {
      const r = within(`backup-row-${id}`, `backup-restore-${id}`)!;
      expect(r).not.toBeNull();
      expect(r.tagName).toBe("BUTTON");
      expect(r.textContent!.trim()).toBe("Restore");
      for (const part of ["time", "label", "detail"]) expect(within(`backup-row-${id}`, `backup-${part}-${id}`)).not.toBeNull();
    }
    expect(q("backups-loading")).toBeNull();
    expect(q("backups-empty")).toBeNull();
    expect(q("backups-error")).toBeNull();
  });

  it("AC-16: the explanation appears before the list, and rows keep the order returned (not sorted)", async () => {
    const api = new FakeApi();
    await onBackups(api, [m(ID2, { savedAt: "2024-03-14T07:06:40.000Z" }), m(ID1)]);
    const ids = Array.from(document.querySelectorAll('[data-testid^="backup-row-"]')).map((e) => e.getAttribute("data-testid"));
    expect(ids).toEqual([`backup-row-${ID2}`, `backup-row-${ID1}`]);
    expect(
      must("backups-explain").compareDocumentPosition(must(`backup-row-${ID2}`)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("AC-17: while listBackups is pending the loading text shows; an empty list shows 'No backups yet.'", async () => {
    const api = new FakeApi();
    await onBackups(api, null);
    expect(text("backups-loading")).toBe("Loading backups...");
    expect(q("backups-empty")).toBeNull();
    api.resolveList({ ok: true, backups: [] });
    await settle();
    expect(q("backups-loading")).toBeNull();
    expect(text("backups-empty")).toBe("No backups yet.");
    expect(document.querySelectorAll('[data-testid^="backup-row-"]').length).toBe(0);
  });

  it("AC-39: counts boundary (0,0) and (1,1)", async () => {
    const api = new FakeApi();
    await onBackups(api, [m("1-1", { expenseCount: 0, paymentCount: 0 }), m("2-2", { expenseCount: 1, paymentCount: 1 }), m("3-3", { expenseCount: 2, paymentCount: 2 })]);
    expect(text("backup-detail-1-1")).toBe("0 expenses, 0 payments");
    expect(text("backup-detail-2-2")).toBe("1 expense, 1 payment");
    expect(text("backup-detail-3-3")).toBe("2 expenses, 2 payments");
  });

  it("AC-34: labels are text, not HTML", async () => {
    const api = new FakeApi();
    await onBackups(api, [m("1-1", { label: "<b>x</b>" })]);
    expect(text("backup-label-1-1")).toBe("<b>x</b>");
    expect(document.querySelectorAll("b").length).toBe(0);
    expect(must("backup-label-1-1").children.length).toBe(0);
  });

  it("AC-38: unicode labels render unchanged", async () => {
    const api = new FakeApi();
    await onBackups(api, [m("1-1", { label: 'Added "Café ☕"' }), m("2-2", { label: "Added Élodie" })]);
    expect(text("backup-label-1-1")).toBe('Added "Café ☕"');
    expect(text("backup-label-2-2")).toBe("Added Élodie");
  });
});

describe("backups screen: listBackups call count", () => {
  it("AC-20: entering from the dashboard calls it once; a background re-render does not call again", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "");
    expect(api.listCount).toBe(0);
    go("#/backup");
    expect(api.listCount).toBe(1);
    api.resolveList({ ok: true, backups: TWO() });
    await settle();
    fireVisibility("visible");
    api.resolveLoad(ok(2, withOther(A1())));
    await settle();
    expect(api.listCount).toBe(1);
    must(`backup-row-${ID1}`);
  });

  it("AC-20: leaving and returning makes 2 calls in total", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/backup");
    expect(api.listCount).toBe(1);
    api.resolveList({ ok: true, backups: TWO() });
    await settle();
    go("#/history");
    expect(api.listCount).toBe(1);
    go("#/backup");
    expect(api.listCount).toBe(2);
  });

  it("AC-20: starting on #/backup without cache: one call after the load completes", async () => {
    const api = new FakeApi();
    mountSync(api, { hash: "#/backup" });
    api.resolveLoad(ok(1, A1()));
    await settle();
    expect(api.listCount).toBe(1);
    must("backups-loading");
    fireVisibility("visible");
    api.resolveLoad(ok(2, A1()));
    await settle();
    expect(api.listCount).toBe(1);
  });

  it("AC-20: a completed sync-refresh load while on the backups screen does not call again (list also resolved)", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/backup");
    api.resolveList({ ok: true, backups: TWO() });
    await settle();
    fireVisibility("visible");
    api.resolveLoad(ok(2, A1()));
    await settle();
    expect(api.listCount).toBe(1);
    expect(document.querySelectorAll('[data-testid^="backup-row-"]').length).toBe(2);
  });
});

describe("backups screen: restore flow", () => {
  it("AC-18: Restore shows the confirmation with the exact question, No (left) and Yes, restore (right)", async () => {
    const api = new FakeApi();
    await onBackups(api);
    expect(q("backup-confirm")).toBeNull();
    click(`backup-restore-${ID1}`);
    const conf = must("backup-confirm");
    expect(must(`backup-row-${ID1}`).contains(conf)).toBe(true);
    const p = conf.querySelector("p")!;
    expect(p.textContent!.trim()).toBe(QUESTION);
    expect(must("backup-confirm-no").tagName).toBe("BUTTON");
    expect(must("backup-confirm-yes").tagName).toBe("BUTTON");
    expect(text("backup-confirm-no")).toBe("No");
    expect(text("backup-confirm-yes")).toBe("Yes, restore");
    expect(conf.contains(must("backup-confirm-no"))).toBe(true);
    expect(conf.contains(must("backup-confirm-yes"))).toBe(true);
    expect(
      must("backup-confirm-no").compareDocumentPosition(must("backup-confirm-yes")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(api.actCount).toBe(0);
  });

  it("AC-18: No removes the confirmation and makes no call", async () => {
    const api = new FakeApi();
    await onBackups(api);
    click(`backup-restore-${ID1}`);
    click("backup-confirm-no");
    expect(q("backup-confirm")).toBeNull();
    expect(api.actCount).toBe(0);
    expect(hash()).toBe("#/backup");
    must(`backup-row-${ID1}`);
  });

  it("AC-18: Yes, restore makes exactly one act, is disabled while pending, then goes home with the returned ledger cached", async () => {
    const api = new FakeApi();
    const { store } = await onBackups(api);
    click(`backup-restore-${ID2}`);
    click("backup-confirm-yes");
    expect(api.actCount).toBe(1);
    expect(api.acts[0].action).toEqual({ action: "restoreBackup", id: ID2 });
    expect(isDisabled("backup-confirm-yes")).toBe(true);
    click("backup-confirm-yes");
    expect(api.actCount).toBe(1);
    const restored = withOther(A1(), "Rent");
    api.resolveAct(ok(5, restored));
    await settle();
    expect(hash()).toBe("#/");
    must("person-card-p1");
    expect(q("backups-explain")).toBeNull();
    // Rent: p2 paid 100.00 equal split => p2 +50; Dinner: p1 +22.75 => p1 net -27.25
    expect(text("person-balance-p1")).toBe("-$27.25");
    expect(text("person-balance-p2")).toBe("+$27.25");
    const c = readCache(store)!;
    expect(c.version).toBe(5);
    expect(plain(c.ledger.toJSON())).toEqual(plain(restored.toJSON()));
  });

  it("AC-19: opening a second row's confirmation closes the first", async () => {
    const api = new FakeApi();
    await onBackups(api);
    click(`backup-restore-${ID1}`);
    expect(must(`backup-row-${ID1}`).contains(must("backup-confirm"))).toBe(true);
    click(`backup-restore-${ID2}`);
    expect(document.querySelectorAll('[data-testid="backup-confirm"]').length).toBe(1);
    expect(must(`backup-row-${ID2}`).contains(must("backup-confirm"))).toBe(true);
    expect(must(`backup-row-${ID1}`).contains(must("backup-confirm"))).toBe(false);
    expect(api.actCount).toBe(0);
  });

  it("AC-33: UNKNOWN_BACKUP shows form-error, closes the confirmation, keeps list, hash, held ledger and cache", async () => {
    const api = new FakeApi();
    const { store } = await onBackups(api);
    const cached = store.map.get(CACHE_KEY);
    const writes = cacheWrites(store);
    click(`backup-restore-${ID1}`);
    click("backup-confirm-yes");
    api.resolveAct(fail("UNKNOWN_BACKUP" as any));
    await settle();
    expect(text("form-error")).toBe(MSG.UNKNOWN);
    expect(q("backup-confirm")).toBeNull();
    expect(hash()).toBe("#/backup");
    expect(document.querySelectorAll('[data-testid^="backup-row-"]').length).toBe(2);
    expect(store.map.get(CACHE_KEY)).toBe(cached);
    expect(cacheWrites(store)).toBe(writes);
    go("#/");
    expect(text("person-balance-p1")).toBe("+$22.75");
  });

  it("AC-33: NETWORK shows the NETWORK_ACTION text", async () => {
    const api = new FakeApi();
    await onBackups(api);
    click(`backup-restore-${ID1}`);
    click("backup-confirm-yes");
    api.resolveAct(fail("NETWORK"));
    await settle();
    expect(text("form-error")).toBe(MSG.NETWORK_ACTION);
    expect(q("backup-confirm")).toBeNull();
    expect(hash()).toBe("#/backup");
  });

  it("AC-33: BACKUP_UNAVAILABLE shows its message", async () => {
    const api = new FakeApi();
    await onBackups(api);
    click(`backup-restore-${ID1}`);
    click("backup-confirm-yes");
    api.resolveAct(fail("BACKUP_UNAVAILABLE" as any));
    await settle();
    expect(text("form-error")).toBe(MSG.UNAVAILABLE);
  });
});

describe("backups screen: list failures", () => {
  it("AC-32: BACKUP_NOT_CONFIGURED shows backups-error with role alert", async () => {
    const api = new FakeApi();
    await onBackups(api, null);
    api.resolveList({ ok: false, code: "BACKUP_NOT_CONFIGURED" });
    await settle();
    expect(text("backups-error")).toBe(MSG.NOT_CONFIGURED);
    expect(must("backups-error").getAttribute("role")).toBe("alert");
    expect(q("backups-loading")).toBeNull();
    expect(text("backups-explain")).toBe(EXPLAIN);
  });

  it("AC-32: NETWORK and BACKUP_UNAVAILABLE messages", async () => {
    for (const [code, msg] of [
      ["NETWORK", MSG.NETWORK],
      ["BACKUP_UNAVAILABLE", MSG.UNAVAILABLE],
    ] as const) {
      const api = new FakeApi();
      await onBackups(api, null);
      api.resolveList({ ok: false, code });
      await settle();
      expect(text("backups-error"), code).toBe(msg);
      cleanupSync();
    }
  });

  it("AC-32: UNAUTHORIZED shows the passcode screen", async () => {
    const api = new FakeApi();
    await onBackups(api, null);
    api.resolveList({ ok: false, code: "UNAUTHORIZED" });
    await settle();
    must("passcode-screen");
    expect(q("backups-error")).toBeNull();
    expect(q("backups-explain")).toBeNull();
  });

  it("AC-37: a list that resolves after navigating to #/history changes nothing on screen", async () => {
    const api = new FakeApi();
    const { root } = await onBackups(api, null);
    go("#/history");
    const before = root.innerHTML;
    api.resolveList({ ok: true, backups: TWO() });
    await settle();
    expect(root.innerHTML).toBe(before);
    expect(document.querySelectorAll('[data-testid^="backup-"]').length).toBe(0);
    expect(hash()).toBe("#/history");
  });

  it("AC-37: a failure that resolves after leaving also changes nothing (no passcode screen, no error)", async () => {
    const api = new FakeApi();
    const { root } = await onBackups(api, null);
    go("#/");
    const before = root.innerHTML;
    api.resolveList({ ok: false, code: "BACKUP_NOT_CONFIGURED" });
    await settle();
    expect(root.innerHTML).toBe(before);
    expect(q("backups-error")).toBeNull();
  });

  it("AC-37: an old response does not leak into a later visit (second visit shows its own loading)", async () => {
    const api = new FakeApi();
    await onBackups(api, null);
    go("#/history");
    go("#/backup");
    expect(api.listCount).toBe(2);
    must("backups-loading");
    api.resolveList({ ok: true, backups: TWO() }, 0); // stale first response
    await settle();
    expect(q("backup-row-" + ID1)).toBeNull();
    must("backups-loading");
    api.resolveList({ ok: true, backups: [m("9-9")] }, 1);
    await settle();
    expect(document.querySelectorAll('[data-testid^="backup-row-"]').length).toBe(1);
    must("backup-row-9-9");
  });
});

describe("backups screen: lock and local mode", () => {
  it("AC-22: lock-button remains, comes after the list, and clears passcode and cache", async () => {
    const api = new FakeApi();
    const { store } = await onBackups(api);
    const lock = must("lock-button");
    expect(lock.tagName).toBe("BUTTON");
    expect(
      must(`backup-row-${ID2}`).compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    click("lock-button");
    expect(api.count("clearPasscode")).toBe(1);
    expect(api.hasPasscode()).toBe(false);
    expect(store.map.has(CACHE_KEY)).toBe(false);
    must("passcode-screen");
    expect(q("person-card-p1")).toBeNull();
  });

  it("AC-21: local mode shows Backups and the unavailable text; no lock-button; no export/import ids", () => {
    mount(memStore(), "#/backup");
    expect(document.querySelector("h1")!.textContent!.trim()).toBe("Backups");
    expect(text("backups-unavailable")).toBe("Backups are only available in the shared app.");
    expect(q("lock-button")).toBeNull();
    for (const id of [
      "export-text",
      "export-download",
      "import-file",
      "import-text",
      "import-submit",
      "import-confirm",
      "import-confirm-yes",
      "import-confirm-no",
      "backups-explain",
      "backups-loading",
      "backups-error",
      "backups-empty",
    ]) {
      expect(q(id), id).toBeNull();
    }
    expect(document.querySelectorAll('[data-testid^="backup-row-"]').length).toBe(0);
    expect(document.querySelectorAll('[data-testid^="import-"]').length).toBe(0);
    expect(document.querySelectorAll('[data-testid^="export-"]').length).toBe(0);
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it("removed export/import ids are also absent on the sync Backups screen", async () => {
    const api = new FakeApi();
    await onBackups(api);
    expect(document.querySelectorAll('[data-testid^="import-"]').length).toBe(0);
    expect(document.querySelectorAll('[data-testid^="export-"]').length).toBe(0);
    expect(document.querySelector("textarea")).toBeNull();
    expect(PASS.length).toBeGreaterThan(0);
  });
});
