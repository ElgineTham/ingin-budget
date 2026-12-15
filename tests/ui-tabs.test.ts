// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach } from "vitest";
import {
  FakeApi,
  A,
  A1,
  ok,
  fail,
  settle,
  boot,
  mountSync,
  cleanupSync,
  memStore,
  mount,
  q,
  must,
  text,
  attr,
  go,
} from "./sync-helpers";
import { base, eq } from "./ui-helpers";

afterEach(cleanupSync);

const TABS = [
  ["nav-home", "#/", "Home"],
  ["nav-history", "#/history", "History"],
  ["nav-backup", "#/backup", "Backups"],
] as const;

function testIds(): string[] {
  return Array.from(document.querySelectorAll("[data-testid]")).map((e) => e.getAttribute("data-testid")!);
}
function expectCurrent(current: string | null) {
  for (const [id] of TABS) {
    const el = must(id);
    if (id === current) expect(el.getAttribute("aria-current"), id).toBe("page");
    else {
      expect(el.hasAttribute("aria-current"), id).toBe(false);
    }
  }
}
function expectTabBar() {
  const bar = must("tab-bar");
  expect(bar.tagName).toBe("NAV");
  const links = Array.from(bar.querySelectorAll("a"));
  expect(links.map((a) => a.getAttribute("data-testid"))).toEqual(TABS.map((t) => t[0]));
  expect(links.map((a) => a.getAttribute("href"))).toEqual(TABS.map((t) => t[1]));
  expect(links.map((a) => a.textContent!.trim())).toEqual(TABS.map((t) => t[2]));
  expect(bar.children.length).toBe(3);
}

describe("tab bar (local mode)", () => {
  it("AC-12: dashboard tab bar has the three links in order, Home current", () => {
    mount(memStore(), "");
    expectTabBar();
    expectCurrent("nav-home");
  });

  it("AC-12: #/history makes only History current; #/backup only Backups", () => {
    mount(memStore(), "#/history");
    expectTabBar();
    expectCurrent("nav-history");
    go("#/backup");
    expectTabBar();
    expectCurrent("nav-backup");
    go("#/");
    expectCurrent("nav-home");
  });

  it("AC-12: '#' and '#/' are both the Home tab", () => {
    for (const h of ["#", "#/"]) {
      mount(memStore(), h);
      expectCurrent("nav-home");
      cleanupSync();
    }
  });

  it("AC-12: there is exactly one tab bar and no aria-current anywhere else in it", () => {
    mount(memStore(), "");
    expect(document.querySelectorAll('[data-testid="tab-bar"]').length).toBe(1);
    expect(must("tab-bar").querySelectorAll("[aria-current]").length).toBe(1);
  });

  it("AC-13: absent on breakdown, forms, edit form and not-found", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    for (const h of ["#/breakdown/p2/p1", "#/expense/new", "#/payment/new", "#/expense/e1/edit", "#/nope", "#/breakdown/p1/p1"]) {
      mount(memStore(L), h);
      expect(q("tab-bar"), h).toBeNull();
      expect(q("nav-home"), h).toBeNull();
      cleanupSync();
    }
  });

  it("AC-13: the tab bar disappears when navigating to a form and returns on the way back", () => {
    mount(memStore(), "");
    must("tab-bar");
    go("#/expense/new");
    expect(q("tab-bar")).toBeNull();
    go("#/");
    must("tab-bar");
  });

  it("AC-14: dashboard order (empty ledger with hint): cards, hint, record payment, add expense, tab bar", () => {
    mount(memStore(), "");
    const ids = testIds();
    const at = (t: string) => ids.indexOf(t);
    for (const t of ["person-card-p1", "person-card-p2", "dashboard-hint", "nav-record-payment", "nav-add-expense", "tab-bar"]) {
      expect(at(t), t).toBeGreaterThan(-1);
    }
    expect(at("person-card-p1")).toBeLessThan(at("person-card-p2"));
    expect(at("person-card-p2")).toBeLessThan(at("dashboard-hint"));
    expect(at("dashboard-hint")).toBeLessThan(at("nav-record-payment"));
    expect(at("nav-record-payment")).toBeLessThan(at("nav-add-expense"));
    expect(at("nav-add-expense")).toBeLessThan(at("tab-bar"));
    expect(ids.slice(at("tab-bar"))).toEqual(["tab-bar", "nav-home", "nav-history", "nav-backup"]);
    expect(q("sync-refresh")).toBeNull();
  });

  it("AC-14: without a hint, the actions still follow the cards and precede the tab bar", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    mount(memStore(L), "");
    expect(q("dashboard-hint")).toBeNull();
    const ids = testIds();
    expect(ids.indexOf("nav-record-payment")).toBeGreaterThan(ids.indexOf("person-card-p2"));
    expect(ids.indexOf("nav-add-expense")).toBe(ids.indexOf("nav-record-payment") + 1);
    expect(ids.indexOf("tab-bar")).toBeGreaterThan(ids.indexOf("nav-add-expense"));
  });

  it("AC-14: the actions keep their hrefs and texts; the old History/Backup quick links are gone from the dashboard body", () => {
    mount(memStore(), "");
    expect(attr("nav-add-expense", "href")).toBe("#/expense/new");
    expect(attr("nav-record-payment", "href")).toBe("#/payment/new");
    expect(text("nav-add-expense")).toBe("Add expense");
    expect(text("nav-record-payment")).toBe("Record payment");
    // nav-history / nav-backup exist once each, inside the tab bar only
    for (const id of ["nav-history", "nav-backup"]) {
      expect(document.querySelectorAll(`[data-testid="${id}"]`).length).toBe(1);
      expect(must("tab-bar").contains(must(id))).toBe(true);
    }
    expect(must("tab-bar").contains(must("nav-add-expense"))).toBe(false);
    expect(must("tab-bar").contains(must("nav-record-payment"))).toBe(false);
  });

  it("AC-14: the actions stay after the cards when a card is expanded", () => {
    mount(memStore(), "");
    (must("person-toggle-p1") as HTMLElement).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    const ids = testIds();
    expect(ids.indexOf("person-details-p1")).toBeGreaterThan(-1);
    expect(ids.indexOf("nav-record-payment")).toBeGreaterThan(ids.indexOf("person-details-p1"));
    expect(ids.indexOf("nav-record-payment")).toBeGreaterThan(ids.indexOf("person-card-p2"));
  });

  it("AC-15: History and Backups have no back-link; breakdown and forms still have one", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    for (const h of ["#/history", "#/backup"]) {
      mount(memStore(L), h);
      expect(q("back-link"), h).toBeNull();
      cleanupSync();
    }
    for (const h of ["#/breakdown/p2/p1", "#/nope"]) {
      mount(memStore(L), h);
      expect(attr("back-link", "href"), h).toBe("#/");
      cleanupSync();
    }
    // forms keep their cancel link (they never had a back-link)
    for (const h of ["#/expense/new", "#/payment/new", "#/expense/e1/edit"]) {
      mount(memStore(L), h);
      expect(attr("form-cancel", "href"), h).toBe("#/");
      cleanupSync();
    }
  });
});

describe("tab bar (sync mode)", () => {
  it("AC-12: present on dashboard, history and backups in sync mode with the right current tab", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "");
    expectTabBar();
    expectCurrent("nav-home");
    go("#/history");
    expectTabBar();
    expectCurrent("nav-history");
    go("#/backup");
    expectTabBar();
    expectCurrent("nav-backup");
  });

  it("AC-13: absent on breakdown and forms in sync mode", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/breakdown/p2/p1");
    expect(q("tab-bar")).toBeNull();
    go("#/expense/new");
    expect(q("tab-bar")).toBeNull();
    go("#/payment/new");
    expect(q("tab-bar")).toBeNull();
    go("#/nope");
    expect(q("tab-bar")).toBeNull();
  });

  it("AC-13: absent on the passcode screen for every route, and the loading screen", async () => {
    for (const h of ["", "#/history", "#/backup"]) {
      const api = new FakeApi(null);
      mountSync(api, { hash: h });
      must("passcode-screen");
      expect(q("tab-bar"), h).toBeNull();
      cleanupSync();
    }
    const api = new FakeApi();
    mountSync(api);
    must("loading");
    expect(q("tab-bar")).toBeNull();
  });

  it("AC-13: absent on the load-error screen", async () => {
    const api = new FakeApi();
    mountSync(api);
    api.resolveLoad(fail("NETWORK"));
    await settle();
    must("load-error");
    expect(q("tab-bar")).toBeNull();
  });

  it("AC-13: the tab bar is gone after a lock (passcode screen)", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "#/backup");
    must("tab-bar");
    (must("lock-button") as HTMLElement).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    must("passcode-screen");
    expect(q("tab-bar")).toBeNull();
  });

  it("AC-14: in sync mode sync-refresh comes before the first person card; order otherwise as in local mode", async () => {
    const api = new FakeApi();
    await boot(api, A(), "");
    const ids = testIds();
    const at = (t: string) => ids.indexOf(t);
    expect(at("sync-refresh")).toBeGreaterThan(-1);
    expect(at("sync-refresh")).toBeLessThan(at("person-card-p1"));
    expect(at("person-card-p2")).toBeLessThan(at("dashboard-hint"));
    expect(at("dashboard-hint")).toBeLessThan(at("nav-record-payment"));
    expect(at("nav-record-payment")).toBeLessThan(at("nav-add-expense"));
    expect(at("nav-add-expense")).toBeLessThan(at("tab-bar"));
  });

  it("AC-14: sync-refresh is still a button with the same behavior", async () => {
    const api = new FakeApi();
    await boot(api, A1(), "");
    expect(must("sync-refresh").tagName).toBe("BUTTON");
    (must("sync-refresh") as HTMLElement).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(api.loadCount).toBe(2);
    api.resolveLoad(ok(2, A1()));
    await settle();
  });
});
