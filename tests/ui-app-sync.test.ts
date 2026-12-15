// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach } from "vitest";
import { Ledger } from "../src/ledger";
import { formatSignedCents } from "../src/ui/money";
import {
  KEY,
  CACHE_KEY,
  PASS,
  FakeApi,
  A,
  A1,
  DINNER,
  withOther,
  cloneL,
  plain,
  ok,
  fail,
  settle,
  boot,
  mountSync,
  cleanupSync,
  putCache,
  readCache,
  cacheWrites,
  fireVisibility,
  pressKey,
  isDisabled,
  memStore,
  q,
  must,
  text,
  val,
  checked,
  click,
  set,
  setChecked,
  select,
  go,
  hash,
  optionList,
} from "./sync-helpers";
import type { FakeStore } from "./sync-helpers";

afterEach(cleanupSync);

const MSG = {
  WRONG: "Wrong passcode.",
  NETWORK: "Can't reach the server. Check your connection.",
  NETWORK_ACTION: "Can't reach the server. It may not have saved, so check History before trying again.",
  SERVER: "Something went wrong on the server. Try again.",
  OFFLINE: "Offline. Showing last synced data.",
  OVER: "That would make payments exceed what's owed.",
  EMPTY: "Enter an amount.",
  INVALID_BACKUP: "That backup isn't valid.",
  MISSING: "Backup must include Elgine and Celine.",
  SPLIT: "Split doesn't add up. Check the people and amounts.",
};

function bal(id: string): string {
  return text("person-balance-" + id);
}
function expectBalances(L: Ledger) {
  expect(bal("p1")).toBe(formatSignedCents(L.getSummary("p1").balanceCents));
  expect(bal("p2")).toBe(formatSignedCents(L.getSummary("p2").balanceCents));
}
function expectCache(store: FakeStore, version: number, L: Ledger) {
  const c = readCache(store);
  expect(c, "cache missing").not.toBeNull();
  expect(c!.version).toBe(version);
  expect(plain(c!.ledger.toJSON())).toEqual(plain(L.toJSON()));
}
function fillValidExpense(desc = "Dinner", amount = "45.50") {
  set("field-description", desc);
  set("field-amount", amount);
}
const DINNER_INPUT = {
  description: "Dinner",
  amountCents: 4550,
  paidBy: "p1",
  date: "2024-03-15",
  split: { type: "equal", participants: ["p1", "p2"] },
  receiptUrl: "",
};

describe("startup and passcode screen", () => {
  it("AC-41: no passcode shows the passcode screen only and does not load", () => {
    const api = new FakeApi(null);
    mountSync(api);
    must("passcode-screen");
    expect(q("person-card-p1")).toBeNull();
    expect(q("loading")).toBeNull();
    expect(api.count("load")).toBe(0);
    expect((must("passcode-input") as HTMLInputElement).type).toBe("password");
    expect(must("passcode-submit").tagName).toBe("BUTTON");
  });

  it("AC-41: passcode screen replaces every route", () => {
    const api = new FakeApi(null);
    for (const h of ["#/history", "#/backup", "#/expense/new", "#/payment/new", "#/nope"]) {
      mountSync(api, { hash: h });
      must("passcode-screen");
      expect(q("not-found")).toBeNull();
      expect(q("form-submit")).toBeNull();
      cleanupSync();
    }
  });

  it("AC-42: submitting a passcode calls setPasscode then load, then shows server data and caches it", async () => {
    const api = new FakeApi(null);
    const { store } = mountSync(api);
    set("passcode-input", PASS);
    click("passcode-submit");
    expect(api.log).toEqual([["setPasscode", PASS], ["load"]]);
    const L = A1();
    api.resolveLoad(ok(4, L));
    await settle();
    expect(q("passcode-screen")).toBeNull();
    expectBalances(L);
    expect(bal("p1")).toBe("+$22.75");
    expectCache(store, 4, L);
  });

  it("AC-43: passcode but no cache shows loading first, then the dashboard", async () => {
    const api = new FakeApi();
    mountSync(api);
    expect(text("loading")).toBe("Loading...");
    expect(q("person-card-p1")).toBeNull();
    expect(api.loadCount).toBe(1);
    api.resolveLoad(ok(1, A1()));
    await settle();
    expect(q("loading")).toBeNull();
    expect(bal("p1")).toBe("+$22.75");
  });

  it("AC-44: valid cache renders synchronously; newer load updates; expanded card stays expanded", async () => {
    const api = new FakeApi();
    const store = memStore();
    putCache(store, A1(), 1);
    mountSync(api, { store });
    expect(q("loading")).toBeNull();
    expect(bal("p1")).toBe("+$22.75");
    expect(api.loadCount).toBe(1);
    click("person-toggle-p1");
    must("person-details-p1");
    const L2 = cloneL(A1());
    L2.addExpense({ description: "Lunch", amountCents: 2000, paidBy: "p2", date: "2024-03-11", split: { type: "equal", participants: ["p1", "p2"] } } as any);
    api.resolveLoad(ok(2, L2));
    await settle();
    expect(bal("p1")).toBe("+$12.75");
    expect(bal("p2")).toBe("-$12.75");
    must("person-details-p1");
    expect(must("person-toggle-p1").getAttribute("aria-expanded")).toBe("true");
    expect(q("person-details-p2")).toBeNull();
    expectCache(store, 2, L2);
  });

  it("AC-44: cache version is the baseline: an equal version is applied, a lower one is ignored", async () => {
    const L5 = A1();
    const Lother = withOther(A1());
    {
      const api = new FakeApi();
      const store = memStore();
      putCache(store, L5, 5);
      mountSync(api, { store });
      api.resolveLoad(ok(4, Lother));
      await settle();
      expect(bal("p1")).toBe("+$22.75");
      expectCache(store, 5, L5);
    }
    cleanupSync();
    {
      const api = new FakeApi();
      const store = memStore();
      putCache(store, L5, 5);
      mountSync(api, { store });
      api.resolveLoad(ok(5, Lother));
      await settle();
      expectBalances(Lother);
      expectCache(store, 5, Lother);
    }
  });

  it("AC-45: a load response on a form route does not re-render the form", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    set("field-description", "Taxi");
    const el = must("field-description");
    // trigger another load via visibility and resolve with newer data
    fireVisibility("visible");
    expect(api.loadCount).toBe(2);
    api.resolveLoad(ok(2, A1()));
    await settle();
    expect(must("field-description")).toBe(el);
    expect(val("field-description")).toBe("Taxi");
    set("field-amount", "10");
    click("form-submit");
    expect(api.actCount).toBe(1);
    expect(api.acts[0].action).toEqual({
      action: "addExpense",
      input: { ...DINNER_INPUT, description: "Taxi", amountCents: 1000 },
    });
  });

  it("AC-45: payment and edit forms are also not re-rendered by a load", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/payment/new");
    set("field-note", "typed note");
    fireVisibility("visible");
    api.resolveLoad(ok(2, withOther(A1())));
    await settle();
    expect(val("field-note")).toBe("typed note");
    go("#/expense/e1/edit");
    set("field-description", "Edited");
    fireVisibility("visible");
    api.resolveLoad(ok(3, withOther(A1(), "Rent2")));
    await settle();
    expect(val("field-description")).toBe("Edited");
  });

  it("AC-45: non-form routes (history, backup, breakdown) re-render after a load", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/history");
    expect(q("history-row-e2")).toBeNull();
    fireVisibility("visible");
    api.resolveLoad(ok(2, withOther(A1())));
    await settle();
    must("history-row-e2");
    go("#/breakdown/p1/p2");
    expect(text("breakdown-total")).toBe("$50.00");
    fireVisibility("visible");
    api.resolveLoad(ok(3, A()));
    await settle();
    expect(text("breakdown-total")).toBe("$0.00");
    go("#/backup");
    fireVisibility("visible");
    api.resolveLoad(ok(4, A1()));
    await settle();
    expect(JSON.parse((must("export-text") as HTMLTextAreaElement).value)).toEqual(plain(A1().toJSON()));
  });

  it("AC-45: a load that finished while on a form route is used by the next submit's navigation", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fireVisibility("visible");
    const L = withOther(A());
    api.resolveLoad(ok(2, L));
    await settle();
    // loaded data not shown on the form, but dashboard (next render) shows it
    go("#/");
    expectBalances(L);
  });

  it("AC-46: sync-refresh calls load; a second click while pending makes no second call", async () => {
    const api = new FakeApi();
    await boot(api, A1());
    expect(api.loadCount).toBe(1);
    click("sync-refresh");
    expect(api.loadCount).toBe(2);
    click("sync-refresh");
    expect(api.loadCount).toBe(2);
    api.resolveLoad(ok(2, A1()));
    await settle();
    click("sync-refresh");
    expect(api.loadCount).toBe(3);
    expect(must("sync-refresh").tagName).toBe("BUTTON");
  });

  it("AC-47: visibilitychange visible triggers one load; hidden triggers none", async () => {
    const api = new FakeApi();
    await boot(api, A1());
    fireVisibility("hidden");
    expect(api.loadCount).toBe(1);
    fireVisibility("visible");
    expect(api.loadCount).toBe(2);
    api.resolveLoad(ok(2, A1()));
    await settle();
    fireVisibility("hidden");
    expect(api.loadCount).toBe(2);
    await settle();
    expect(api.loadCount).toBe(2);
  });

  it("AC-47: no polling (no further loads happen on their own)", async () => {
    const api = new FakeApi();
    await boot(api, A1());
    await new Promise((r) => setTimeout(r, 50));
    expect(api.loadCount).toBe(1);
  });

  it("AC-66: visibilitychange while a load is pending does not start another", async () => {
    const api = new FakeApi();
    mountSync(api);
    expect(api.loadCount).toBe(1);
    fireVisibility("visible");
    fireVisibility("visible");
    expect(api.loadCount).toBe(1);
    api.resolveLoad(ok(1, A1()));
    await settle();
    fireVisibility("visible");
    expect(api.loadCount).toBe(2);
  });
});

describe("mutations", () => {
  it("AC-48: new expense", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A(), "#/expense/new");
    fillValidExpense();
    click("form-submit");
    expect(api.actCount).toBe(1);
    expect(api.acts[0].action).toEqual({ action: "addExpense", input: DINNER_INPUT });
    const mine = A();
    mine.addExpense({ ...DINNER_INPUT, receiptUrl: null } as any);
    const L = withOther(mine);
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/");
    expectBalances(L);
    expect(bal("p1")).not.toBe("+$22.75");
    expectCache(store, 2, L);
  });

  it("AC-48: new expense with exact split, receipt and untrimmed text sends values as typed", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    set("field-description", "  Concert  ");
    set("field-amount", "90");
    set("field-receipt", "  https://example.com/r  ");
    select("field-paid-by", "p2");
    set("field-date", "2024-03-01");
    select("field-split-type", "exact");
    set("field-share-p1", "60");
    set("field-share-p2", "30");
    click("form-submit");
    expect(api.acts[0].action).toEqual({
      action: "addExpense",
      input: {
        description: "  Concert  ",
        amountCents: 9000,
        paidBy: "p2",
        date: "2024-03-01",
        split: { type: "exact", shares: { p1: 6000, p2: 3000 } },
        receiptUrl: "  https://example.com/r  ",
      },
    });
  });

  it("AC-48: exact split sends only non-blank shares; equal sends checked ids in order", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fillValidExpense("X", "10");
    select("field-split-type", "exact");
    set("field-share-p2", "10");
    click("form-submit");
    expect((api.acts[0].action as any).input.split).toEqual({ type: "exact", shares: { p2: 1000 } });
  });

  it("AC-48: edit expense", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A1(), "#/expense/e1/edit");
    set("field-amount", "60");
    click("form-submit");
    expect(api.acts[0].action).toEqual({
      action: "updateExpense",
      id: "e1",
      input: {
        description: "Dinner",
        amountCents: 6000,
        paidBy: "p1",
        date: "2024-03-10",
        split: { type: "equal", participants: ["p1", "p2"] },
        receiptUrl: "",
      },
    });
    const mine = A1();
    mine.updateExpense("e1", { ...DINNER, amountCents: 6000, split: { type: "equal", participants: ["p1", "p2"] } } as any);
    const L = withOther(mine);
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/history");
    must("history-row-e1");
    must("history-row-e2");
    expect(text("history-row-e1").includes("$60.00")).toBe(true);
    expectCache(store, 2, L);
  });

  it("AC-48: delete expense (confirm yes)", async () => {
    const api = new FakeApi();
    const base = A1();
    base.addExpense({ description: "Second", amountCents: 1000, paidBy: "p1", date: "2024-03-11", split: { type: "equal", participants: ["p1", "p2"] } } as any);
    const { store } = await boot(api, base, "#/history");
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    expect(api.acts.map((a) => a.action)).toEqual([{ action: "deleteExpense", id: "e1" }]);
    const mine = cloneL(base);
    mine.deleteExpense("e1");
    const L = withOther(mine, "FromOther");
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/history");
    expect(q("history-row-e1")).toBeNull();
    must("history-row-e2");
    must("history-row-e3");
    expectCache(store, 2, L);
  });

  it("AC-48: payment", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A1(), "#/payment/new");
    set("field-amount", "10");
    set("field-note", " venmo ");
    click("form-submit");
    expect(api.acts[0].action).toEqual({
      action: "addSettlement",
      input: { from: "p2", to: "p1", amountCents: 1000, date: "2024-03-15", note: " venmo " },
    });
    const mine = A1();
    mine.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-15", note: "venmo" });
    const L = withOther(mine);
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/");
    expectBalances(L);
    expectCache(store, 2, L);
  });

  it("AC-48: payment with empty note sends note as typed (empty string)", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/payment/new?from=p2&to=p1&amount=1000");
    click("form-submit");
    expect(api.acts[0].action).toEqual({
      action: "addSettlement",
      input: { from: "p2", to: "p1", amountCents: 1000, date: "2024-03-15", note: "" },
    });
  });

  it("AC-48: delete payment (confirm yes)", async () => {
    const api = new FakeApi();
    const base = A1();
    base.addSettlement({ from: "p2", to: "p1", amountCents: 1000, date: "2024-03-16", note: "venmo" });
    const { store } = await boot(api, base, "#/history");
    click("history-delete-s1");
    click("history-confirm-yes-s1");
    expect(api.acts.map((a) => a.action)).toEqual([{ action: "deleteSettlement", id: "s1" }]);
    const mine = cloneL(base);
    mine.deleteSettlement("s1");
    const L = withOther(mine);
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/history");
    expect(q("history-row-s1")).toBeNull();
    must("history-row-e2");
    expectCache(store, 2, L);
  });

  it("AC-48: add person sends the name as typed and stays on the form", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A(), "#/expense/new");
    set("add-person-name", " Bob ");
    click("add-person-submit");
    expect(api.acts.map((a) => a.action)).toEqual([{ action: "addPerson", name: " Bob " }]);
    const mine = A();
    mine.addPerson("Bob");
    const L = withOther(mine);
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/expense/new");
    expectCache(store, 2, L);
  });

  it("AC-48: import (confirm yes) sends replace with the parsed data", async () => {
    const api = new FakeApi();
    const imp = A();
    imp.addPerson("Bob");
    imp.addExpense({ description: "Groceries", amountCents: 9000, paidBy: "p1", date: "2024-03-05", split: { type: "equal", participants: ["p1", "p2", "p3"] } } as any);
    const { store } = await boot(api, A(), "#/backup");
    set("import-text", JSON.stringify(imp.toJSON(), null, 2));
    click("import-submit");
    must("import-confirm");
    expect(api.actCount).toBe(0);
    click("import-confirm-yes");
    expect(api.acts.length).toBe(1);
    expect(api.acts[0].action).toEqual({ action: "replace", data: plain(imp.toJSON()) });
    const L = withOther(imp);
    api.resolveAct(ok(2, L));
    await settle();
    expect(hash()).toBe("#/");
    expectBalances(L);
    expectCache(store, 2, L);
  });

  it("AC-49: add person updates the form's controls and keeps typed values", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    set("field-description", "Taxi");
    set("field-amount", "12");
    setChecked("field-participant-p2", false);
    set("add-person-name", "Bob");
    click("add-person-submit");
    const mine = A();
    mine.addPerson("Bob");
    api.resolveAct(ok(2, withOther(mine)));
    await settle();
    expect(optionList("field-paid-by").find((o) => o.value === "p3")).toEqual({ value: "p3", text: "Bob" });
    expect(checked("field-participant-p3")).toBe(false);
    expect(checked("field-participant-p2")).toBe(false);
    expect(checked("field-participant-p1")).toBe(true);
    expect(val("field-description")).toBe("Taxi");
    expect(val("field-amount")).toBe("12");
    expect(val("add-person-name")).toBe("");
    expect(hash()).toBe("#/expense/new");
  });

  it("AC-50: lock-button clears the passcode and cache and shows the passcode screen", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A1(), "#/backup");
    expect(must("lock-button").tagName).toBe("BUTTON");
    click("lock-button");
    expect(api.log.filter((e) => e[0] === "clearPasscode").length).toBe(1);
    expect(store.map.has(CACHE_KEY)).toBe(false);
    must("passcode-screen");
    expect(q("person-card-p1")).toBeNull();
    expect(q("export-text")).toBeNull();
  });

  it("AC-51: local mode (no api) still mounts the dashboard and shows no sync elements", () => {
    const store = memStore();
    window.location.hash = "";
    const root = document.createElement("div");
    document.body.appendChild(root);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return import("../src/ui/app").then(({ mountApp }) => {
      const app = mountApp(root, { store: store as any, now: () => new Date(2024, 2, 15, 10, 0) });
      expect(root.querySelector('[data-testid="person-card-p1"]')).not.toBeNull();
      expect(root.querySelector('[data-testid="passcode-screen"]')).toBeNull();
      expect(root.querySelector('[data-testid="loading"]')).toBeNull();
      expect(root.querySelector('[data-testid="sync-refresh"]')).toBeNull();
      expect(store.map.has(KEY)).toBe(true);
      expect(store.map.has(CACHE_KEY)).toBe(false);
      app.unmount();
    });
  });

  it("AC-52: STORAGE_KEY is never read, written or removed in sync mode", async () => {
    const ops: string[] = [];
    const store = memStore();
    const g = store.getItem, s = store.setItem, r = store.removeItem;
    store.getItem = (k) => (ops.push("get:" + k), g(k));
    store.setItem = (k, v) => (ops.push("set:" + k), s(k, v));
    store.removeItem = (k) => (ops.push("remove:" + k), r(k));
    store.map.set(KEY, "{broken");
    const api = new FakeApi();
    mountSync(api, { store });
    api.resolveLoad(ok(1, A()));
    await settle();
    expect(q("storage-error")).toBeNull();
    must("person-card-p1");
    go("#/expense/new");
    fillValidExpense();
    click("form-submit");
    api.resolveAct(ok(2, A1()));
    await settle();
    expect(hash()).toBe("#/");
    go("#/backup");
    click("lock-button");
    expect(ops.filter((o) => o.endsWith(":" + KEY))).toEqual([]);
    expect(store.map.get(KEY)).toBe("{broken");
    expect(q("storage-error")).toBeNull();
  });

  it("AC-52: no save-error and actions succeed even when setItem throws", async () => {
    const store = memStore();
    store.setItem = () => {
      throw new Error("quota");
    };
    const api = new FakeApi();
    mountSync(api, { store });
    api.resolveLoad(ok(1, A()));
    await settle();
    go("#/expense/new");
    fillValidExpense();
    click("form-submit");
    api.resolveAct(ok(2, A1()));
    await settle();
    expect(hash()).toBe("#/");
    expect(bal("p1")).toBe("+$22.75");
    expect(q("save-error")).toBeNull();
    expect(q("storage-error")).toBeNull();
    expect(q("form-error")).toBeNull();
  });
});

describe("sync error handling", () => {
  it("AC-53: invalid passcodes show Wrong passcode and make no calls", () => {
    for (const bad of ["", "a".repeat(11), "pässcode-long-enough", "a".repeat(101), "abcdefghijk\t"]) {
      const api = new FakeApi(null);
      mountSync(api);
      set("passcode-input", bad);
      click("passcode-submit");
      expect(text("passcode-error"), JSON.stringify(bad)).toBe(MSG.WRONG);
      expect(api.log).toEqual([]);
      cleanupSync();
    }
  });

  it("AC-53: 12 and 100 characters are accepted", () => {
    for (const good of ["a".repeat(12), "Zq7! ".repeat(20)]) {
      const api = new FakeApi(null);
      mountSync(api);
      set("passcode-input", good);
      click("passcode-submit");
      expect(api.log).toEqual([["setPasscode", good], ["load"]]);
      cleanupSync();
    }
  });

  it("AC-54: UNAUTHORIZED after entering a passcode clears it and shows the error", async () => {
    const api = new FakeApi(null);
    mountSync(api);
    set("passcode-input", "a-wrong-passcode");
    click("passcode-submit");
    api.resolveLoad(fail("UNAUTHORIZED"));
    await settle();
    expect(api.log).toEqual([["setPasscode", "a-wrong-passcode"], ["load"], ["clearPasscode"]]);
    must("passcode-screen");
    expect(text("passcode-error")).toBe(MSG.WRONG);
    expect(q("person-card-p1")).toBeNull();
  });

  it("AC-54: a stored passcode rejected at startup shows the passcode screen, not the cached data", async () => {
    const api = new FakeApi();
    const store = memStore();
    putCache(store, A1(), 1);
    mountSync(api, { store });
    expect(bal("p1")).toBe("+$22.75");
    api.resolveLoad(fail("UNAUTHORIZED"));
    await settle();
    expect(api.count("clearPasscode")).toBe(1);
    must("passcode-screen");
    expect(text("passcode-error")).toBe(MSG.WRONG);
    expect(q("person-card-p1")).toBeNull();
    expect(q("person-balance-p1")).toBeNull();
  });

  it("AC-54: other failure after entering a passcode renders as a load failure", async () => {
    const api = new FakeApi(null);
    mountSync(api);
    set("passcode-input", PASS);
    click("passcode-submit");
    api.resolveLoad(fail("NETWORK"));
    await settle();
    expect(q("passcode-screen")).toBeNull();
    expect(text("load-error")).toBe(MSG.NETWORK);
    expect(api.count("clearPasscode")).toBe(0);
  });

  for (const code of ["NETWORK", "SERVER_ERROR"] as const) {
    it(`AC-55: ${code} load failure with cached data keeps the data and shows the banner everywhere`, async () => {
      const api = new FakeApi();
      const store = memStore();
      putCache(store, A1(), 1);
      mountSync(api, { store });
      api.resolveLoad(fail(code));
      await settle();
      expect(bal("p1")).toBe("+$22.75");
      expect(q("load-error")).toBeNull();
      const routes = ["#/", "#/history", "#/backup", "#/breakdown/p2/p1"];
      for (const r of routes) {
        go(r);
        expect(text("sync-banner"), r).toBe(MSG.OFFLINE);
      }
      go("#/");
      click("sync-refresh");
      expect(api.loadCount).toBe(2);
      api.resolveLoad(ok(2, A1()));
      await settle();
      for (const r of routes) {
        go(r);
        expect(q("sync-banner"), r).toBeNull();
      }
    });
  }

  it("AC-55: banner appears on form routes and is removed by a later successful action", async () => {
    const api = new FakeApi();
    const store = memStore();
    putCache(store, A(), 1);
    mountSync(api, { store, hash: "#/expense/new" });
    api.resolveLoad(fail("NETWORK"));
    await settle();
    expect(text("sync-banner")).toBe(MSG.OFFLINE);
    set("add-person-name", "Bob");
    click("add-person-submit");
    const L = A();
    L.addPerson("Bob");
    api.resolveAct(ok(2, L));
    await settle();
    expect(q("sync-banner")).toBeNull();
  });

  it("AC-55: a failure after an earlier successful load keeps showing the loaded data with the banner", async () => {
    const api = new FakeApi();
    mountSync(api);
    api.resolveLoad(ok(1, A1()));
    await settle();
    expect(q("sync-banner")).toBeNull();
    click("sync-refresh");
    api.resolveLoad(fail("SERVER_ERROR"));
    await settle();
    expect(bal("p1")).toBe("+$22.75");
    expect(text("sync-banner")).toBe(MSG.OFFLINE);
  });

  it("AC-56: load failure with no cache shows load-error and retry works", async () => {
    for (const [code, msg] of [["NETWORK", MSG.NETWORK], ["SERVER_ERROR", MSG.SERVER]] as const) {
      const api = new FakeApi();
      mountSync(api);
      api.resolveLoad(fail(code));
      await settle();
      expect(text("load-error")).toBe(msg);
      expect(q("loading")).toBeNull();
      expect(q("sync-banner")).toBeNull();
      expect(must("load-retry").tagName).toBe("BUTTON");
      click("load-retry");
      expect(api.loadCount).toBe(2);
      api.resolveLoad(ok(1, A1()));
      await settle();
      expect(q("load-error")).toBeNull();
      expect(bal("p1")).toBe("+$22.75");
      cleanupSync();
    }
  });

  it("AC-56: failed retry keeps the load-error screen", async () => {
    const api = new FakeApi();
    mountSync(api);
    api.resolveLoad(fail("NETWORK"));
    await settle();
    click("load-retry");
    api.resolveLoad(fail("SERVER_ERROR"));
    await settle();
    expect(text("load-error")).toBe(MSG.SERVER);
  });

  it("AC-57: invalid caches are ignored: loading shows, no error", () => {
    const noCeline = new Ledger();
    noCeline.addPerson("Elgine");
    noCeline.addPerson("Bob");
    const caches = [
      "garbage text",
      JSON.stringify({ version: "x", data: A().toJSON() }),
      JSON.stringify({ version: 1, data: { nope: true } }),
      JSON.stringify({ version: 1, data: noCeline.toJSON() }),
      JSON.stringify({ data: A().toJSON() }),
      "null",
    ];
    for (const raw of caches) {
      const api = new FakeApi();
      const store = memStore();
      store.map.set(CACHE_KEY, raw);
      mountSync(api, { store });
      expect(text("loading"), raw).toBe("Loading...");
      for (const id of ["load-error", "sync-banner", "passcode-screen", "storage-error", "person-card-p1"]) {
        expect(q(id), raw + " " + id).toBeNull();
      }
      cleanupSync();
    }
  });

  it("AC-58: a stale load response (lower version) is ignored", async () => {
    const api = new FakeApi();
    const store = memStore();
    putCache(store, A1(), 1);
    mountSync(api, { store, hash: "#/history" });
    must("history-row-e1");
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    const L3 = A();
    api.resolveAct(ok(3, L3));
    await settle();
    expect(q("history-row-e1")).toBeNull();
    api.resolveLoad(ok(2, A1()), 0);
    await settle();
    expect(q("history-row-e1")).toBeNull();
    expect(q("sync-banner")).toBeNull();
    expectCache(store, 3, L3);
  });

  it("AC-58: a stale act response is also ignored, an equal version is applied", async () => {
    const api = new FakeApi();
    const store = memStore();
    putCache(store, A(), 5);
    mountSync(api, { store, hash: "#/expense/new" });
    api.resolveLoad(ok(5, A()));
    await settle();
    set("add-person-name", "Bob");
    click("add-person-submit");
    const LBob = A();
    LBob.addPerson("Bob");
    api.resolveAct(ok(4, LBob));
    await settle();
    expectCache(store, 5, A());
    expect(q("field-participant-p3")).toBeNull();
  });

  it("AC-59: a ledger-coded act failure shows its message, keeps values, no navigation, no cache write", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A1(), "#/payment/new");
    const writes = cacheWrites(store);
    const cached = store.map.get(CACHE_KEY);
    set("field-amount", "10");
    set("field-note", "hello");
    click("form-submit");
    api.resolveAct(fail("OVERPAYMENT"));
    await settle();
    expect(text("form-error")).toBe(MSG.OVER);
    expect(hash()).toBe("#/payment/new");
    expect(val("field-amount")).toBe("10");
    expect(val("field-note")).toBe("hello");
    expect(cacheWrites(store)).toBe(writes);
    expect(store.map.get(CACHE_KEY)).toBe(cached);
  });

  for (const [code, msg] of [["NETWORK", MSG.NETWORK_ACTION], ["SERVER_ERROR", MSG.SERVER]] as const) {
    it(`AC-60: act failing with ${code}`, async () => {
      const api = new FakeApi();
      const { store } = await boot(api, A(), "#/expense/new");
      const writes = cacheWrites(store);
      fillValidExpense("Dinner", "45.50");
      click("form-submit");
      api.resolveAct(fail(code));
      await settle();
      expect(text("form-error")).toBe(msg);
      expect(hash()).toBe("#/expense/new");
      expect(val("field-description")).toBe("Dinner");
      expect(val("field-amount")).toBe("45.50");
      expect(isDisabled("form-submit")).toBe(false);
      expect(cacheWrites(store)).toBe(writes);
    });
  }

  it("AC-61: act returning UNAUTHORIZED shows the passcode screen; re-entry renders the same hash", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/payment/new");
    set("field-amount", "10");
    click("form-submit");
    api.resolveAct(fail("UNAUTHORIZED"));
    await settle();
    expect(api.count("clearPasscode")).toBe(1);
    must("passcode-screen");
    expect(text("passcode-error")).toBe(MSG.WRONG);
    expect(q("form-submit")).toBeNull();
    set("passcode-input", PASS);
    click("passcode-submit");
    api.resolveLoad(ok(2, A1()));
    await settle();
    expect(q("passcode-screen")).toBeNull();
    must("field-from");
    expect(hash()).toBe("#/payment/new");
  });

  it("AC-62: a failed history delete leaves the row, closes the confirmation and shows form-error", async () => {
    const cases: [any, string][] = [
      ["NETWORK", MSG.NETWORK_ACTION],
      ["SERVER_ERROR", MSG.SERVER],
      ["UNKNOWN_EXPENSE", "That expense no longer exists."],
      ["OVERPAYMENT", MSG.OVER],
    ];
    for (const [code, msg] of cases) {
      const api = new FakeApi();
      await boot(api, A1(), "#/history");
      click("history-delete-e1");
      click("history-confirm-yes-e1");
      api.resolveAct(fail(code));
      await settle();
      must("history-row-e1");
      expect(q("history-confirm-e1"), code).toBeNull();
      expect(text("form-error"), code).toBe(msg);
      cleanupSync();
    }
  });

  it("AC-63: client-side validation runs first and makes no act call", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/expense/new");
    set("field-description", "Dinner");
    click("form-submit");
    expect(text("form-error")).toBe(MSG.EMPTY);
    expect(api.actCount).toBe(0);
    // blank exact shares
    set("field-amount", "10");
    select("field-split-type", "exact");
    click("form-submit");
    expect(text("form-error")).toBe(MSG.SPLIT);
    expect(api.actCount).toBe(0);
    set("field-share-p1", "abc");
    click("form-submit");
    expect(text("form-error")).toBe("Enter an amount like 12.50.");
    expect(api.actCount).toBe(0);
  });

  it("AC-63: payment form invalid amounts make no act call", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/payment/new");
    click("form-submit");
    expect(text("form-error")).toBe(MSG.EMPTY);
    set("field-amount", "12.345");
    click("form-submit");
    expect(text("form-error")).toBe("Use at most 2 decimal places.");
    expect(api.actCount).toBe(0);
  });

  it("AC-64: in flight, the expense submit is disabled and ignores second click and Enter", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fillValidExpense();
    click("form-submit");
    expect(isDisabled("form-submit")).toBe(true);
    click("form-submit");
    pressKey("field-description", "Enter");
    pressKey("field-amount", "Enter");
    expect(api.actCount).toBe(1);
    api.resolveAct(fail("NETWORK"));
    await settle();
    expect(isDisabled("form-submit")).toBe(false);
    click("form-submit");
    expect(api.actCount).toBe(2);
  });

  it("AC-64: in flight, add-person-submit is disabled and ignores second click and Enter", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    set("add-person-name", "Bob");
    click("add-person-submit");
    expect(isDisabled("add-person-submit")).toBe(true);
    click("add-person-submit");
    pressKey("add-person-name", "Enter");
    expect(api.actCount).toBe(1);
    api.resolveAct(fail("SERVER_ERROR"));
    await settle();
    expect(isDisabled("add-person-submit")).toBe(false);
  });

  it("AC-64: in flight, history-confirm-yes is disabled and ignores a second click", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/history");
    click("history-delete-e1");
    click("history-confirm-yes-e1");
    expect(isDisabled("history-confirm-yes-e1")).toBe(true);
    click("history-confirm-yes-e1");
    expect(api.actCount).toBe(1);
    api.resolveAct(fail("NETWORK"));
    await settle();
    must("history-row-e1");
    // AC-62: a failed history delete closes the confirmation (row stays).
    expect(q("history-confirm-yes-e1")).toBeNull();
    expect(api.actCount).toBe(1);
  });

  it("AC-64: in flight, import-confirm-yes is disabled and ignores a second click", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/backup");
    set("import-text", JSON.stringify(A1().toJSON()));
    click("import-submit");
    click("import-confirm-yes");
    expect(isDisabled("import-confirm-yes")).toBe(true);
    click("import-confirm-yes");
    expect(api.actCount).toBe(1);
    api.resolveAct(fail("NETWORK"));
    await settle();
    // Spec: "The button is re-enabled when the call fails."
    const again = q("import-confirm-yes") as HTMLButtonElement | null;
    expect(again).not.toBeNull();
    expect(again!.disabled).toBe(false);
    expect(api.actCount).toBe(1);
    expect(text("form-error")).toBe(MSG.NETWORK_ACTION);
    expect(hash()).toBe("#/backup");
  });

  it("AC-65: unmount while load is pending: later result changes nothing", async () => {
    const api = new FakeApi();
    const { root, app, store } = mountSync(api);
    app.unmount();
    expect(root.innerHTML).toBe("");
    api.resolveLoad(ok(1, A1()));
    await settle();
    expect(root.innerHTML).toBe("");
    expect(store.map.has(CACHE_KEY)).toBe(false);
    expect(cacheWrites(store)).toBe(0);
  });

  it("AC-65: unmount while act is pending: later result changes nothing", async () => {
    const api = new FakeApi();
    const { root, app, store } = await boot(api, A(), "#/expense/new");
    fillValidExpense();
    click("form-submit");
    const writes = cacheWrites(store);
    const cached = store.map.get(CACHE_KEY);
    app.unmount();
    api.resolveAct(ok(2, A1()));
    await settle();
    expect(root.innerHTML).toBe("");
    expect(cacheWrites(store)).toBe(writes);
    expect(store.map.get(CACHE_KEY)).toBe(cached);
    expect(hash()).toBe("#/expense/new");
  });

  it("AC-65: unmount while a failing result is pending also changes nothing", async () => {
    const api = new FakeApi();
    const { root, app } = mountSync(api);
    app.unmount();
    api.resolveLoad(fail("UNAUTHORIZED"));
    await settle();
    expect(root.innerHTML).toBe("");
    expect(api.count("clearPasscode")).toBe(0);
  });

  it("AC-67: cache write failure does not break a successful load", async () => {
    const api = new FakeApi();
    const store = memStore();
    store.setItem = () => {
      throw new Error("quota");
    };
    mountSync(api, { store });
    api.resolveLoad(ok(1, A1()));
    await settle();
    expect(bal("p1")).toBe("+$22.75");
    for (const id of ["load-error", "sync-banner", "form-error", "save-error", "passcode-screen"]) {
      expect(q(id), id).toBeNull();
    }
  });

  it("AC-68: invalid imports show the old messages and make no act call", async () => {
    const bob = new Ledger();
    bob.addPerson("Bob");
    const api = new FakeApi();
    await boot(api, A(), "#/backup");
    const cases: [string, string][] = [
      ["not json", MSG.INVALID_BACKUP],
      ['{"version":2}', MSG.INVALID_BACKUP],
      [JSON.stringify(bob.toJSON()), MSG.MISSING],
    ];
    for (const [t, msg] of cases) {
      set("import-text", t);
      click("import-submit");
      expect(text("form-error"), t).toBe(msg);
      expect(q("import-confirm")).toBeNull();
    }
    expect(api.actCount).toBe(0);
  });

  it("AC-68: valid import asks for confirmation; No makes no call; Yes calls replace", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/backup");
    const data = A1().toJSON();
    set("import-text", JSON.stringify(data));
    click("import-submit");
    expect(must("import-confirm").textContent).toContain("Replace all current data?");
    expect(api.actCount).toBe(0);
    click("import-confirm-no");
    expect(q("import-confirm")).toBeNull();
    expect(api.actCount).toBe(0);
    click("import-submit");
    click("import-confirm-yes");
    expect(api.acts.map((a) => a.action)).toEqual([{ action: "replace", data: plain(data) }]);
  });
});
