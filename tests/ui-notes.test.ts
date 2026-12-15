// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
// Spec: specs/notes-and-payment-color.md, Part 2 (UI). AC-8..12, 17, 18, 19.
import { describe, it, expect, afterEach } from "vitest";
import { messageFor } from "../src/ui/messages";
import {
  FakeApi,
  A,
  boot,
  cleanupSync,
  memStore,
  mount,
  q,
  must,
  text,
  attr,
  val,
  set,
  click,
  go,
  hash,
  stored,
  base,
  eq,
  state,
  expectUnsaved,
  inRow,
  rowText,
  pressKey,
  ids,
  settle,
  ok,
} from "./sync-helpers";

afterEach(cleanupSync);

const EQ2 = { type: "equal", participants: ["p1", "p2"] };
const NOTE = "Celine's birthday";
const NOTE_ERR = "Note must be at most 200 characters.";

/** p1 Elgine, p2 Celine. e1 has a note, e2 does not. s1 has note "venmo", s2 none. */
function seed() {
  const L = base();
  L.addExpense(eq({ description: "Dinner", amountCents: 3000, split: EQ2, date: "2024-03-05", note: NOTE }));
  L.addExpense(eq({ description: "Lunch", amountCents: 2000, split: EQ2, date: "2024-03-04" }));
  L.addSettlement({ from: "p2", to: "p1", amountCents: 500, date: "2024-03-10", note: "venmo" });
  L.addSettlement({ from: "p2", to: "p1", amountCents: 300, date: "2024-03-11" });
  return L;
}

function fillValid() {
  set("field-description", "Dinner");
  set("field-amount", "45.50");
}

function labelTextFor(input: HTMLElement): string | null {
  const byFor = input.id ? document.querySelector(`label[for="${input.id}"]`) : null;
  const lab = byFor ?? input.closest("label");
  return lab ? lab.textContent!.trim() : null;
}

function follows(a: Element, b: Element): boolean {
  return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("expense form field-note", () => {
  it("AC-9: field-note is an input[type=text] between field-receipt and field-split-type", () => {
    mount(memStore(), "#/expense/new");
    const all = Array.from(document.querySelectorAll("[data-testid]")).map((e) => e.getAttribute("data-testid")!);
    const i = (t: string) => all.indexOf(t);
    expect(i("field-note")).toBeGreaterThan(-1);
    expect(i("field-receipt")).toBeGreaterThan(-1);
    expect(i("field-split-type")).toBeGreaterThan(-1);
    expect(i("field-note")).toBeGreaterThan(i("field-receipt"));
    expect(i("field-note")).toBeLessThan(i("field-split-type"));
    expect(all.filter((t) => t === "field-note")).toHaveLength(1);
    const el = must("field-note") as HTMLInputElement;
    expect(el.tagName).toBe("INPUT");
    expect(el.type).toBe("text");
    expect(follows(must("field-receipt"), el)).toBe(true);
    expect(follows(el, must("field-split-type"))).toBe(true);
  });

  it("AC-9: existing form elements keep their relative order", () => {
    mount(memStore(), "#/expense/new");
    const all = Array.from(document.querySelectorAll("[data-testid]")).map((e) => e.getAttribute("data-testid")!);
    const rest = all.filter((t) => t !== "field-note");
    const pos = (t: string) => rest.indexOf(t);
    const order = ["field-description", "field-amount", "field-receipt", "field-split-type", "form-submit"];
    for (const t of order) expect(pos(t), t).toBeGreaterThan(-1);
    for (let k = 1; k < order.length; k++) expect(pos(order[k]), order[k]).toBeGreaterThan(pos(order[k - 1]));
  });

  it("AC-9: label text, placeholder, autocomplete, enterkeyhint", () => {
    mount(memStore(), "#/expense/new");
    const el = must("field-note");
    expect(labelTextFor(el)).toBe("Note (optional)");
    expect(attr("field-note", "placeholder")).toBe("e.g. Paid with the joint card");
    expect(attr("field-note", "autocomplete")).toBe("off");
    expect(attr("field-note", "enterkeyhint")).toBe(attr("field-description", "enterkeyhint"));
    expect(attr("field-note", "enterkeyhint")).toBe("go");
  });

  it("AC-9: edit form has the same field in the same place", () => {
    mount(memStore(seed()), "#/expense/e1/edit");
    const all = Array.from(document.querySelectorAll("[data-testid]")).map((e) => e.getAttribute("data-testid")!);
    expect(all.indexOf("field-note")).toBeGreaterThan(all.indexOf("field-receipt"));
    expect(all.indexOf("field-note")).toBeLessThan(all.indexOf("field-split-type"));
    expect(labelTextFor(must("field-note"))).toBe("Note (optional)");
    expect(attr("field-note", "placeholder")).toBe("e.g. Paid with the joint card");
    expect(attr("field-note", "enterkeyhint")).toBe("go");
  });

  it("AC-8: local mode saves the typed note", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "Paid with the joint card");
    click("form-submit");
    expect(hash()).toBe("#/");
    expect(stored(store).getExpense("e1").note).toBe("Paid with the joint card");
  });

  it("AC-8: local mode trims the typed note via the ledger", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "   spaced   ");
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBe("spaced");
  });

  it("AC-8: empty note field stores null", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBeNull();
  });

  it("AC-8: Enter on field-note submits the form", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "via enter");
    const ev = pressKey("field-note", "Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(hash()).toBe("#/");
    expect(stored(store).getExpense("e1").note).toBe("via enter");
  });

  it("AC-8: sync mode sends the note in the act input", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fillValid();
    set("field-note", "Paid with the joint card");
    click("form-submit");
    expect(api.actCount).toBe(1);
    const a = api.acts[0].action as any;
    expect(a.action).toBe("addExpense");
    expect(a.input.note).toBe("Paid with the joint card");
  });

  it("AC-8: sync mode whitespace-only note is sent as typed", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fillValid();
    set("field-note", "   ");
    click("form-submit");
    const a = api.acts[0].action as any;
    expect(a.input.note).toBe("   ");
  });

  it("AC-8: whitespace-only note field stores null (local)", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "   ");
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBeNull();
  });

  it("AC-8: sync mode empty note leaves no note key in the input", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fillValid();
    click("form-submit");
    const a = api.acts[0].action as any;
    expect("note" in a.input).toBe(false);
  });

  it("AC-8: sync mode edit sends the note in updateExpense", async () => {
    const L = A();
    L.addExpense({ ...eq({ split: EQ2 }), note: "old" } as any);
    const api = new FakeApi();
    await boot(api, L, "#/expense/e1/edit");
    set("field-note", "new note");
    click("form-submit");
    const a = api.acts[0].action as any;
    expect(a.action).toBe("updateExpense");
    expect(a.input.note).toBe("new note");
  });

  it("AC-8: sync mode edit with empty note sends updateExpense with no note key", async () => {
    const L = A();
    L.addExpense({ ...eq({ split: EQ2 }), note: "old" } as any);
    const api = new FakeApi();
    await boot(api, L, "#/expense/e1/edit");
    set("field-note", "");
    click("form-submit");
    expect(api.actCount).toBe(1);
    const a = api.acts[0].action as any;
    expect(a.action).toBe("updateExpense");
    expect("note" in a.input).toBe(false);
  });

  it("AC-8: edit prefills the stored note; clearing and saving stores null", () => {
    const store = memStore(seed());
    mount(store, "#/expense/e1/edit");
    expect(val("field-note")).toBe(NOTE);
    set("field-note", "");
    click("form-submit");
    expect(hash()).not.toContain("edit");
    expect(stored(store).getExpense("e1").note).toBeNull();
    expect(stored(store).getExpense("e2").note).toBeNull();
  });

  it("AC-8: edit prefills empty string when the note is null", () => {
    mount(memStore(seed()), "#/expense/e2/edit");
    expect(val("field-note")).toBe("");
  });

  it("AC-8: edit can change the note", () => {
    const store = memStore(seed());
    mount(store, "#/expense/e1/edit");
    set("field-note", "changed");
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBe("changed");
  });

  it("AC-8: edit without touching the note keeps it", () => {
    const store = memStore(seed());
    mount(store, "#/expense/e1/edit");
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBe(NOTE);
  });
});

describe("AC-17 note too long in the form", () => {
  it("AC-17: 201 chars shows the message, saves nothing, hash unchanged (local)", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    const baseline = state(store);
    set("field-note", "x".repeat(201));
    click("form-submit");
    expect(text("form-error")).toBe(NOTE_ERR);
    expect(text("form-error")).toBe(messageFor("INVALID_NOTE" as any));
    expect(hash()).toBe("#/expense/new");
    expectUnsaved(store, baseline);
    expect(stored(store).listExpenses()).toHaveLength(0);
  });

  it("AC-17: 200 chars is fine, 200 plus spaces is fine, 201 after trim is not", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "  " + "x".repeat(200) + "  ");
    click("form-submit");
    expect(q("form-error")).toBeNull();
    expect(hash()).toBe("#/");
    expect(stored(store).getExpense("e1").note).toBe("x".repeat(200));
  });

  it("AC-17: edit form with a 201-char note keeps the stored expense", () => {
    const store = memStore(seed());
    mount(store, "#/expense/e1/edit");
    const baseline = state(store);
    set("field-note", "x".repeat(201));
    click("form-submit");
    expect(text("form-error")).toBe(NOTE_ERR);
    expect(hash()).toBe("#/expense/e1/edit");
    expectUnsaved(store, baseline);
    expect(stored(store).getExpense("e1").note).toBe(NOTE);
  });

  it("AC-17: sync mode shows the error and sends nothing", async () => {
    const api = new FakeApi();
    const { store } = await boot(api, A(), "#/expense/new");
    fillValid();
    const baseline = state(store);
    set("field-note", "x".repeat(201));
    click("form-submit");
    // Ambiguity: the spec does not say whether sync mode rejects client-side or via the server's
    // INVALID_NOTE reply. Either way the user must see the error and nothing may be saved.
    if (api.actCount > 0) api.resolveAct({ ok: false, code: "INVALID_NOTE" } as any);
    await settle();
    expect(text("form-error")).toBe(NOTE_ERR);
    expect(hash()).toBe("#/expense/new");
    expect(api.actCount).toBeLessThanOrEqual(1);
    expectUnsaved(store, baseline);
  });

  it("AC-17: sync mode: a server INVALID_NOTE reply also shows the message and keeps the hash", async () => {
    const api = new FakeApi();
    await boot(api, A(), "#/expense/new");
    fillValid();
    set("field-note", "fine");
    click("form-submit");
    expect(api.actCount).toBe(1);
    api.resolveAct({ ok: false, code: "INVALID_NOTE" } as any);
    await settle();
    expect(text("form-error")).toBe(NOTE_ERR);
    expect(hash()).toBe("#/expense/new");
  });
});

describe("History rows", () => {
  it("AC-10: expense and payment notes shown exactly, inside the row, after row-label", () => {
    mount(memStore(seed()), "#/history");
    for (const [row, note] of [
      ["history-row-e1", NOTE],
      ["history-row-s1", "venmo"],
    ] as const) {
      const n = inRow(row, "row-note")!;
      expect(n, row).not.toBeNull();
      expect(n.textContent).toBe(note);
      expect(must(row).contains(n)).toBe(true);
      expect(follows(must(row).querySelector('[data-testid="row-label"]')!, n)).toBe(true);
      expect(rowText(row, "row-label")).not.toContain(note === "venmo" ? "venmo" : NOTE);
    }
  });

  it("AC-10: rows without a note have no row-note", () => {
    mount(memStore(seed()), "#/history");
    expect(inRow("history-row-e2", "row-note")).toBeNull();
    expect(inRow("history-row-s2", "row-note")).toBeNull();
    expect(document.querySelectorAll('[data-testid="row-note"]')).toHaveLength(2);
  });

  it("AC-10: a note cleared by edit disappears from History; an added note appears", () => {
    const store = memStore(seed());
    mount(store, "#/expense/e1/edit");
    set("field-note", "");
    click("form-submit");
    go("#/history");
    expect(inRow("history-row-e1", "row-note")).toBeNull();
    go("#/expense/e2/edit");
    set("field-note", "now has one");
    click("form-submit");
    go("#/history");
    expect(rowText("history-row-e2", "row-note")).toBe("now has one");
  });

  it("AC-10: an expense created via the form shows its trimmed note in History", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "  Paid with the joint card ");
    click("form-submit");
    go("#/history");
    expect(rowText("history-row-e1", "row-note")).toBe("Paid with the joint card");
  });

  it("AC-11: data-kind is expense for expenses and payment for payments", () => {
    mount(memStore(seed()), "#/history");
    expect(attr("history-row-e1", "data-kind")).toBe("expense");
    expect(attr("history-row-e2", "data-kind")).toBe("expense");
    expect(attr("history-row-s1", "data-kind")).toBe("payment");
    expect(attr("history-row-s2", "data-kind")).toBe("payment");
    const rows = ids("history-row-");
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(["expense", "payment"]).toContain(attr(r, "data-kind"));
  });

  it("AC-11: data-kind is set regardless of payer, and for a note-less row", () => {
    const L = base();
    L.addExpense(eq({ description: "A", amountCents: 2000, paidBy: "p2", split: EQ2 }));
    L.addSettlement({ from: "p1", to: "p2", amountCents: 100, date: "2024-03-10" });
    mount(memStore(L), "#/history");
    expect(attr("history-row-e1", "data-kind")).toBe("expense");
    expect(attr("history-row-s1", "data-kind")).toBe("payment");
  });
});

describe("Breakdown items", () => {
  it("AC-12: item-note on the expense item with a note, none on one without", () => {
    mount(memStore(seed()), "#/breakdown/p2/p1");
    const n = inRow("breakdown-item-e1", "item-note")!;
    expect(n).not.toBeNull();
    expect(n.textContent).toBe(NOTE);
    expect(follows(must("breakdown-item-e1").querySelector('[data-testid="item-label"]')!, n)).toBe(true);
    expect(inRow("breakdown-item-e2", "item-note")).toBeNull();
  });

  it("AC-12: existing settlement item-note still works alongside", () => {
    mount(memStore(seed()), "#/breakdown/p2/p1");
    expect(rowText("breakdown-item-s1", "item-note")).toBe("venmo");
    expect(inRow("breakdown-item-s2", "item-note")).toBeNull();
    expect(document.querySelectorAll('[data-testid="item-note"]')).toHaveLength(2);
  });

  it("AC-12: item label does not absorb the note", () => {
    mount(memStore(seed()), "#/breakdown/p2/p1");
    expect(rowText("breakdown-item-e1", "item-label")).toBe("Dinner");
  });
});

describe("AC-18 notes are rendered as text", () => {
  const evil = "<img src=x onerror=alert(1)>";

  it("AC-18: History and breakdown show the literal text, no img created", () => {
    const L = base();
    L.addExpense(eq({ split: EQ2, note: evil }));
    L.addSettlement({ from: "p2", to: "p1", amountCents: 100, date: "2024-03-10", note: evil });
    const { root } = mount(memStore(L), "#/history");
    expect(rowText("history-row-e1", "row-note")).toBe(evil);
    expect(rowText("history-row-s1", "row-note")).toBe(evil);
    expect(root.querySelector("img")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    go("#/breakdown/p2/p1");
    expect(rowText("breakdown-item-e1", "item-note")).toBe(evil);
    expect(rowText("breakdown-item-s1", "item-note")).toBe(evil);
    expect(document.querySelector("img")).toBeNull();
  });

  it("AC-18: typed into the form, it is stored verbatim and the edit form prefill is literal", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", evil);
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBe(evil);
    go("#/history");
    expect(rowText("history-row-e1", "row-note")).toBe(evil);
    expect(document.querySelector("img")).toBeNull();
    go("#/expense/e1/edit");
    expect(val("field-note")).toBe(evil);
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("AC-19 unicode notes", () => {
  it("AC-19: shown unchanged in History, breakdown and the edit form", () => {
    const n = "Café ☕ 🎂";
    const L = base();
    L.addExpense(eq({ split: EQ2, note: n }));
    mount(memStore(L), "#/history");
    expect(rowText("history-row-e1", "row-note")).toBe(n);
    go("#/breakdown/p2/p1");
    expect(rowText("breakdown-item-e1", "item-note")).toBe(n);
    go("#/expense/e1/edit");
    expect(val("field-note")).toBe(n);
  });

  it("AC-19: unicode note typed in the form is saved unchanged", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    fillValid();
    set("field-note", "Café ☕ 🎂");
    click("form-submit");
    expect(stored(store).getExpense("e1").note).toBe("Café ☕ 🎂");
  });
});

describe("old saved data still renders", () => {
  it("AC-7/AC-20 (UI): a stored ledger without note keys loads in the app and shows no row-note", () => {
    const L = base();
    L.addExpense(eq({ split: EQ2 }));
    const raw: any = JSON.parse(JSON.stringify(L.toJSON()));
    const walk = (o: any) => {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === "object") {
        if ("paidBy" in o && "amountCents" in o) delete o.note;
        Object.values(o).forEach(walk);
      }
    };
    walk(raw);
    mount(memStore(JSON.stringify(raw)), "#/history");
    expect(q("history-row-e1")).not.toBeNull();
    expect(inRow("history-row-e1", "row-note")).toBeNull();
  });
});

// keep the unused-import linter quiet for helpers kept for sync-mode parity
void ok;
