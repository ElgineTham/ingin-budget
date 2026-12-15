// @vitest-environment happy-dom
// @vitest-environment-options {"url": "http://localhost:3000/"}
import { describe, it, expect, afterEach } from "vitest";
import {
  memStore,
  stored,
  base,
  eq,
  mount,
  q,
  must,
  text,
  val,
  set,
  select,
  hash,
  optionList,
  FakeApi,
  PASS,
  cleanupSync,
  mountSync,
  pressKey,
} from "./sync-helpers";

afterEach(cleanupSync);

function validExpense() {
  set("field-description", "Dinner");
  set("field-amount", "45.50");
}
function expectExpenseSaved(store: ReturnType<typeof memStore>) {
  expect(hash()).toBe("#/");
  const L = stored(store);
  expect(L.listExpenses().length).toBe(1);
  expect(L.getExpense("e1").amountCents).toBe(4550);
  expect(L.getExpense("e1").shares).toEqual({ p1: 2275, p2: 2275 });
}
function expectNothingSaved(store: ReturnType<typeof memStore>, h = "#/expense/new") {
  expect(hash()).toBe(h);
  expect(stored(store).listExpenses().length).toBe(0);
}

describe("Enter submits (local mode)", () => {
  for (const field of ["field-description", "field-amount", "field-receipt"]) {
    it(`AC-69: Enter on ${field} saves the expense like form-submit`, () => {
      const store = memStore();
      mount(store, "#/expense/new");
      validExpense();
      const ev = pressKey(field, "Enter");
      expect(ev.defaultPrevented).toBe(true);
      expectExpenseSaved(store);
    });
  }

  for (const field of ["field-share-p1", "field-share-p2"]) {
    it(`AC-69: Enter on ${field} in exact mode saves the expense`, () => {
      const store = memStore();
      mount(store, "#/expense/new");
      set("field-description", "Concert");
      set("field-amount", "90");
      select("field-split-type", "exact");
      set("field-share-p1", "60");
      set("field-share-p2", "30");
      const ev = pressKey(field, "Enter");
      expect(ev.defaultPrevented).toBe(true);
      expect(hash()).toBe("#/");
      const L = stored(store);
      expect(L.getExpense("e1").shares).toEqual({ p1: 6000, p2: 3000 });
    });
  }

  function owedStore() {
    const L = base();
    L.addExpense(eq({ amountCents: 6000, split: { type: "equal", participants: ["p1", "p2"] } }));
    return memStore(L);
  }
  for (const field of ["field-amount", "field-note"]) {
    it(`AC-70: Enter on ${field} of the payment form submits`, () => {
      const store = owedStore();
      mount(store, "#/payment/new?from=p2&to=p1&amount=3000");
      expect(val("field-amount")).toBe("30.00");
      const ev = pressKey(field, "Enter");
      expect(ev.defaultPrevented).toBe(true);
      expect(hash()).toBe("#/");
      const s = stored(store).listSettlements();
      expect(s.length).toBe(1);
      expect(s[0]).toMatchObject({ from: "p2", to: "p1", amountCents: 3000 });
    });
  }

  it("AC-71: Enter on add-person-name adds the person and does not save the expense", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    validExpense();
    set("add-person-name", "Bob");
    const ev = pressKey("add-person-name", "Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(optionList("field-paid-by").find((o) => o.value === "p3")).toEqual({ value: "p3", text: "Bob" });
    expect(val("add-person-name")).toBe("");
    expect(q("field-participant-p3")).not.toBeNull();
    expect(val("field-description")).toBe("Dinner");
    expect(stored(store).findPersonByName("Bob")).not.toBeNull();
    expectNothingSaved(store);
  });

  it("AC-73: Enter with an empty amount shows the same error as clicking", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    set("field-description", "Dinner");
    const ev = pressKey("field-description", "Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(text("form-error")).toBe("Enter an amount.");
    expectNothingSaved(store);
  });

  it("AC-73: Enter on the payment form with an empty amount shows the error; add-person with empty name too", () => {
    const store = memStore();
    mount(store, "#/payment/new");
    pressKey("field-note", "Enter");
    expect(text("form-error")).toBe("Enter an amount.");
    expect(hash()).toBe("#/payment/new");
    const store2 = memStore();
    mount(store2, "#/expense/new");
    pressKey("add-person-name", "Enter");
    expect(text("form-error")).toBe("Name must be 1-50 characters.");
    expectNothingSaved(store2);
  });
});

describe("Enter does nothing where it should not act", () => {
  it("AC-74: Enter while composing does nothing and is not prevented", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    validExpense();
    for (const f of ["field-description", "field-amount", "field-receipt"]) {
      const ev = pressKey(f, "Enter", { isComposing: true });
      expect(ev.defaultPrevented, f).toBe(false);
    }
    set("add-person-name", "Bob");
    expect(pressKey("add-person-name", "Enter", { isComposing: true }).defaultPrevented).toBe(false);
    expect(optionList("field-paid-by").some((o) => o.value === "p3")).toBe(false);
    expectNothingSaved(store);
  });

  it("AC-74: other keys do nothing", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    validExpense();
    for (const key of ["a", "Tab", "Escape", " ", "ArrowDown", "enter"]) {
      for (const f of ["field-description", "field-amount", "field-receipt"]) {
        const ev = pressKey(f, key);
        expect(ev.defaultPrevented, `${key} on ${f}`).toBe(false);
      }
    }
    expectNothingSaved(store);
  });

  it("AC-74: Enter on select, checkbox and date inputs does nothing", () => {
    const store = memStore();
    mount(store, "#/expense/new");
    validExpense();
    for (const f of ["field-paid-by", "field-split-type", "field-participant-p1", "field-date"]) {
      const ev = pressKey(f, "Enter");
      expect(ev.defaultPrevented, f).toBe(false);
      expectNothingSaved(store);
    }
  });

  it("AC-74: Enter on payment-form selects and date does nothing", () => {
    const store = memStore();
    mount(store, "#/payment/new");
    set("field-amount", "5");
    for (const f of ["field-from", "field-to", "field-date"]) {
      const ev = pressKey(f, "Enter");
      expect(ev.defaultPrevented, f).toBe(false);
    }
    expect(hash()).toBe("#/payment/new");
    expect(q("form-error")).toBeNull();
  });

  it("AC-74: Enter in import-text and import-file does nothing", () => {
    const store = memStore();
    mount(store, "#/backup");
    set("import-text", JSON.stringify(stored(store).toJSON()));
    for (const f of ["import-text", "import-file"]) {
      const ev = pressKey(f, "Enter");
      expect(ev.defaultPrevented, f).toBe(false);
    }
    expect(q("import-confirm")).toBeNull();
    expect(q("form-error")).toBeNull();
    expect(hash()).toBe("#/backup");
  });
});

describe("enterkeyhint", () => {
  it("AC-75: expense form inputs", () => {
    mount(memStore(), "#/expense/new");
    for (const id of ["field-description", "field-amount", "field-receipt", "add-person-name"]) {
      expect(must(id).getAttribute("enterkeyhint"), id).toBe("go");
    }
    select("field-split-type", "exact");
    for (const id of ["field-share-p1", "field-share-p2"]) {
      expect(must(id).getAttribute("enterkeyhint"), id).toBe("go");
    }
  });

  it("AC-75: payment form inputs", () => {
    mount(memStore(), "#/payment/new");
    for (const id of ["field-amount", "field-note"]) {
      expect(must(id).getAttribute("enterkeyhint"), id).toBe("go");
    }
  });

  it("AC-75: passcode-input", () => {
    mountSync(new FakeApi(null));
    expect(must("passcode-input").getAttribute("enterkeyhint")).toBe("go");
  });

  it("AC-75: edit expense form inputs", () => {
    const L = base();
    L.addExpense(eq({ split: { type: "equal", participants: ["p1", "p2"] } }));
    mount(memStore(L), "#/expense/e1/edit");
    for (const id of ["field-description", "field-amount", "field-receipt", "add-person-name"]) {
      expect(must(id).getAttribute("enterkeyhint"), id).toBe("go");
    }
  });
});

describe("Enter in the passcode input (sync mode)", () => {
  it("AC-72: Enter submits the passcode exactly like passcode-submit", () => {
    const api = new FakeApi(null);
    mountSync(api);
    set("passcode-input", PASS);
    const ev = pressKey("passcode-input", "Enter");
    expect(ev.defaultPrevented).toBe(true);
    expect(api.log).toEqual([["setPasscode", PASS], ["load"]]);
  });

  it("AC-72: Enter with an invalid passcode shows the error and calls nothing", () => {
    const api = new FakeApi(null);
    mountSync(api);
    set("passcode-input", "short");
    pressKey("passcode-input", "Enter");
    expect(text("passcode-error")).toBe("Wrong passcode.");
    expect(api.log).toEqual([]);
  });

  it("AC-72/74: other keys and composing Enter do nothing in the passcode input", () => {
    const api = new FakeApi(null);
    mountSync(api);
    set("passcode-input", PASS);
    expect(pressKey("passcode-input", "a").defaultPrevented).toBe(false);
    expect(pressKey("passcode-input", "Enter", { isComposing: true }).defaultPrevented).toBe(false);
    expect(api.log).toEqual([]);
  });
});
