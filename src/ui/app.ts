import { Ledger, LedgerError } from "../ledger";
import type { Expense, ExpenseInput, Person, Settlement, SplitInput } from "../ledger";
import { formatDate, todayLocal } from "./dates";
import { messageFor } from "./messages";
import type { MessageCode } from "./messages";
import { centsToInput, formatCents, formatSignedCents, parseAmount } from "./money";
import { parseRoute } from "./routes";
import type { Route } from "./routes";
import {
  MEMBERS,
  STORAGE_KEY,
  exportFilename,
  exportText,
  loadLedger,
  parseBackup,
  saveLedger,
} from "./storage";
import type { KeyValueStore } from "./storage";

type Attrs = Record<string, string>;
type Kid = Node | string | null | undefined;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "t") node.setAttribute("data-testid", v);
    else if (k === "cls") node.className = v;
    else node.setAttribute(k, v);
  }
  for (const kid of kids) {
    if (kid === null || kid === undefined) continue;
    node.append(typeof kid === "string" ? document.createTextNode(kid) : kid);
  }
  return node;
}

function link(testid: string, href: string, text: string, cls = "link"): HTMLAnchorElement {
  return el("a", { t: testid, href, cls }, text);
}

function button(testid: string, text: string, cls = "btn"): HTMLButtonElement {
  return el("button", { t: testid, type: "button", cls }, text);
}

function field(label: string, input: HTMLElement): HTMLElement {
  return el("label", { cls: "field" }, el("span", { cls: "field-label" }, label), input);
}

function idNum(id: string): number {
  const n = Number(id.replace(/^\D+/, ""));
  return Number.isFinite(n) ? n : 0;
}

function errorCode(err: unknown): MessageCode | null {
  if (err instanceof LedgerError) return err.code;
  return null;
}

type ErrorBox = {
  host: HTMLElement;
  show(msg: string): void;
  clear(): void;
};

function errorBox(): ErrorBox {
  const host = el("div", { cls: "error-host" });
  return {
    host,
    show(msg: string) {
      host.replaceChildren(el("div", { t: "form-error", cls: "error", role: "alert" }, msg));
    },
    clear() {
      host.replaceChildren();
    },
  };
}

export function mountApp(
  root: HTMLElement,
  deps: { store: KeyValueStore; now: () => Date },
): { unmount(): void } {
  const { store } = deps;
  let ledger: Ledger | null = null;
  let corruptRaw: string | null = null;
  let saveFailed = false;
  let mounted = true;
  let lastKey: string | null = null;
  let expanded = new Set<string>();

  const initial = loadLedger(store);
  if (initial.status === "ok") ledger = initial.ledger;
  else corruptRaw = initial.raw;

  function L(): Ledger {
    return ledger as Ledger;
  }

  function saveBanner(): Node[] {
    return saveFailed
      ? [el("div", { t: "save-error", cls: "banner", role: "alert" }, messageFor("SAVE_FAILED"))]
      : [];
  }

  function persist(): void {
    saveFailed = !saveLedger(store, L());
    const host = root.querySelector('[data-testid="save-error-host"]');
    if (host) host.replaceChildren(...saveBanner());
  }

  function navigate(hash: string): void {
    window.location.hash = hash;
    render();
  }

  // ---------- screens ----------

  function backLink(): HTMLElement {
    return link("back-link", "#/", "Back", "link back");
  }

  function notFoundScreen(): HTMLElement {
    return el(
      "section",
      { cls: "screen" },
      el("h1", { t: "not-found" }, "Page not found"),
      backLink(),
    );
  }

  function corruptScreen(): HTMLElement {
    const raw = el("textarea", { t: "storage-raw", readonly: "", rows: "8", cls: "mono" });
    raw.value = corruptRaw ?? "";
    const confirmHost = el("div");
    const reset = button("storage-reset", "Reset data");
    reset.addEventListener("click", () => {
      const yes = button("storage-reset-yes", "Yes, erase", "btn danger");
      const no = button("storage-reset-no", "No", "btn secondary");
      yes.addEventListener("click", () => {
        store.removeItem(STORAGE_KEY);
        const res = loadLedger(store);
        if (res.status === "ok") {
          ledger = res.ledger;
          corruptRaw = null;
        } else {
          corruptRaw = res.raw;
        }
        navigate("#/");
      });
      no.addEventListener("click", () => confirmHost.replaceChildren());
      confirmHost.replaceChildren(
        el(
          "div",
          { t: "storage-reset-confirm", cls: "confirm" },
          el("p", {}, "Erase the stored data and start fresh?"),
          yes,
          no,
        ),
      );
    });
    return el(
      "section",
      { cls: "screen" },
      el("h1", {}, "Problem with saved data"),
      el("p", { t: "storage-error", cls: "error" }, messageFor("INVALID_DATA")),
      el("p", {}, "Your stored data is untouched. Copy it below before resetting."),
      raw,
      reset,
      confirmHost,
    );
  }

  function summaryRow(testid: string, href: string, name: string, cents: number): HTMLElement {
    return el(
      "a",
      { t: testid, href, cls: "row" },
      el("span", { t: "row-name", cls: "row-name" }, name),
      el("span", { t: "row-amount", cls: "row-amount" }, formatCents(cents)),
    );
  }

  function personCard(p: Person): HTMLElement {
    const lg = L();
    const summary = lg.getSummary(p.id);
    const isOpen = expanded.has(p.id);
    const toggle = el(
      "button",
      { t: `person-toggle-${p.id}`, type: "button", cls: "toggle", "aria-expanded": String(isOpen) },
      p.name,
    );
    const balance = el(
      "span",
      {
        t: `person-balance-${p.id}`,
        cls: "balance " + (summary.balanceCents > 0 ? "pos" : summary.balanceCents < 0 ? "neg" : ""),
      },
      formatSignedCents(summary.balanceCents),
    );
    const card = el(
      "div",
      { t: `person-card-${p.id}`, cls: "card" },
      el("div", { cls: "card-head" }, toggle, balance),
    );
    toggle.addEventListener("click", () => {
      if (expanded.has(p.id)) expanded.delete(p.id);
      else expanded.add(p.id);
      render();
    });
    if (isOpen) {
      const pay = el("div", { t: `pay-list-${p.id}`, cls: "list" }, el("h3", {}, "Pay"));
      if (summary.pay.length === 0) {
        pay.append(el("p", { t: `pay-empty-${p.id}`, cls: "empty" }, "Nothing to pay"));
      }
      for (const row of summary.pay) {
        pay.append(
          summaryRow(
            `pay-row-${p.id}-${row.personId}`,
            `#/breakdown/${p.id}/${row.personId}`,
            lg.getPerson(row.personId).name,
            row.amountCents,
          ),
        );
      }
      const req = el("div", { t: `request-list-${p.id}`, cls: "list" }, el("h3", {}, "Request"));
      if (summary.request.length === 0) {
        req.append(el("p", { t: `request-empty-${p.id}`, cls: "empty" }, "Nothing to request"));
      }
      for (const row of summary.request) {
        req.append(
          summaryRow(
            `request-row-${p.id}-${row.personId}`,
            `#/breakdown/${row.personId}/${p.id}`,
            lg.getPerson(row.personId).name,
            row.amountCents,
          ),
        );
      }
      card.append(el("div", { t: `person-details-${p.id}`, cls: "details" }, pay, req));
    }
    return card;
  }

  function dashboardScreen(): HTMLElement {
    const lg = L();
    const screen = el("section", { cls: "screen" }, el("h1", {}, "Ingin Budget"));
    for (const name of MEMBERS) {
      const p = lg.findPersonByName(name);
      if (!p) continue;
      screen.append(personCard(p));
    }
    screen.append(
      el(
        "nav",
        { cls: "nav" },
        link("nav-add-expense", "#/expense/new", "Add expense", "btn"),
        link("nav-record-payment", "#/payment/new", "Record payment", "btn"),
        link("nav-history", "#/history", "History", "btn secondary"),
        link("nav-backup", "#/backup", "Backup", "btn secondary"),
      ),
    );
    return screen;
  }

  function breakdownScreen(debtorId: string, creditorId: string): HTMLElement {
    const lg = L();
    const ids = new Set(lg.listPeople().map((p) => p.id));
    if (debtorId === creditorId || !ids.has(debtorId) || !ids.has(creditorId)) return notFoundScreen();
    const bd = lg.getBreakdown(debtorId, creditorId);
    const screen = el(
      "section",
      { cls: "screen" },
      backLink(),
      el(
        "h1",
        { t: "breakdown-title" },
        `${lg.getPerson(debtorId).name} owes ${lg.getPerson(creditorId).name}`,
      ),
      el("p", { t: "breakdown-total", cls: "big" }, formatCents(bd.totalCents)),
    );
    if (bd.items.length === 0) {
      screen.append(el("p", { t: "breakdown-empty", cls: "empty" }, "No history yet"));
    }
    for (const it of bd.items) {
      if (it.kind === "expense") {
        const item = el(
          "div",
          { t: `breakdown-item-${it.expenseId}`, cls: "item" },
          el("span", { t: "item-date", cls: "item-date" }, formatDate(it.date)),
          el("span", { t: "item-label", cls: "item-label" }, it.description),
          el("span", { t: "item-amount", cls: "item-amount" }, formatCents(it.shareCents)),
          el("span", { t: "item-detail", cls: "item-detail" }, "Share of " + formatCents(it.expenseAmountCents)),
        );
        if (it.receiptUrl !== null) {
          item.append(
            el(
              "a",
              {
                t: "item-receipt",
                href: it.receiptUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                cls: "item-receipt",
              },
              "Receipt",
            ),
          );
        }
        screen.append(item);
      } else {
        const item = el(
          "div",
          { t: `breakdown-item-${it.settlementId}`, cls: "item settlement" },
          el("span", { t: "item-date", cls: "item-date" }, formatDate(it.date)),
          el("span", { t: "item-label", cls: "item-label" }, "Payment"),
          el("span", { t: "item-amount", cls: "item-amount" }, "-" + formatCents(it.amountCents)),
        );
        if (it.note !== null) item.append(el("span", { t: "item-note", cls: "item-detail" }, it.note));
        screen.append(item);
      }
    }
    if (bd.totalCents > 0) {
      screen.append(
        link(
          "breakdown-pay-link",
          `#/payment/new?from=${debtorId}&to=${creditorId}&amount=${bd.totalCents}`,
          "Record a payment",
          "btn",
        ),
      );
    }
    return screen;
  }

  function historyRow(e: Expense | null, s: Settlement | null, eb: ErrorBox): HTMLElement {
    const lg = L();
    const id = (e ?? s)!.id;
    const date = (e ?? s)!.date;
    const label = e
      ? e.description
      : `Payment: ${lg.getPerson(s!.from).name} → ${lg.getPerson(s!.to).name}`;
    const cents = (e ?? s)!.amountCents;
    const actions = el("div", { cls: "row-actions" });
    if (e) actions.append(link(`history-edit-${id}`, `#/expense/${id}/edit`, "Edit", "btn small secondary"));
    const del = button(`history-delete-${id}`, "Delete", "btn small danger");
    actions.append(del);
    const confirmHost = el("div");
    del.addEventListener("click", () => {
      const yes = button(`history-confirm-yes-${id}`, "Yes, delete", "btn small danger");
      const no = button(`history-confirm-no-${id}`, "No", "btn small secondary");
      no.addEventListener("click", () => confirmHost.replaceChildren());
      yes.addEventListener("click", () => {
        eb.clear();
        try {
          if (e) L().deleteExpense(id);
          else L().deleteSettlement(id);
        } catch (err) {
          const code = errorCode(err);
          if (!code) throw err;
          confirmHost.replaceChildren();
          eb.show(messageFor(code));
          return;
        }
        persist();
        render();
      });
      confirmHost.replaceChildren(
        el("div", { t: `history-confirm-${id}`, cls: "confirm" }, el("span", {}, "Delete this? "), yes, no),
      );
    });
    return el(
      "div",
      { t: `history-row-${id}`, cls: "history-row" },
      el(
        "div",
        { cls: "history-main" },
        el("span", { t: "row-date", cls: "row-date" }, formatDate(date)),
        el("span", { t: "row-label", cls: "row-label" }, label),
        el("span", { t: "row-amount", cls: "row-amount" }, formatCents(cents)),
      ),
      actions,
      confirmHost,
    );
  }

  function historyScreen(): HTMLElement {
    const lg = L();
    const eb = errorBox();
    const screen = el("section", { cls: "screen" }, backLink(), el("h1", {}, "History"), eb.host);
    const rows: { date: string; kind: 0 | 1; num: number; node: () => HTMLElement }[] = [];
    for (const e of lg.listExpenses()) {
      rows.push({ date: e.date, kind: 0, num: idNum(e.id), node: () => historyRow(e, null, eb) });
    }
    for (const s of lg.listSettlements()) {
      rows.push({ date: s.date, kind: 1, num: idNum(s.id), node: () => historyRow(null, s, eb) });
    }
    rows.sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : a.kind !== b.kind ? a.kind - b.kind : b.num - a.num,
    );
    if (rows.length === 0) {
      screen.append(el("p", { t: "history-empty", cls: "empty" }, "No expenses or payments yet"));
    }
    for (const r of rows) screen.append(r.node());
    return screen;
  }

  function expenseFormScreen(expenseId: string | null): HTMLElement {
    const lg = L();
    let existing: Expense | null = null;
    if (expenseId !== null) {
      try {
        existing = lg.getExpense(expenseId);
      } catch {
        return notFoundScreen();
      }
    }
    let people = lg.listPeople();
    const elgine = lg.findPersonByName("Elgine")!;
    const celine = lg.findPersonByName("Celine")!;
    const eb = errorBox();

    const description = el("input", { t: "field-description", type: "text", autocomplete: "off" });
    const amount = el("input", { t: "field-amount", type: "text", inputmode: "decimal", autocomplete: "off" });
    const paidBy = el("select", { t: "field-paid-by" });
    const date = el("input", { t: "field-date", type: "date" });
    const receipt = el("input", { t: "field-receipt", type: "text", autocomplete: "off" });
    const splitType = el("select", { t: "field-split-type" });
    for (const v of ["equal", "exact"]) splitType.append(el("option", { value: v }, v));
    const splitBox = el("div", { cls: "split-box" });

    const checked: Record<string, boolean> = {};
    const shares: Record<string, string> = {};
    for (const p of people) {
      checked[p.id] = p.id === elgine.id || p.id === celine.id;
      shares[p.id] = "";
    }

    description.value = existing ? existing.description : "";
    amount.value = existing ? centsToInput(existing.amountCents) : "";
    date.value = existing ? existing.date : todayLocal(deps.now());
    receipt.value = existing && existing.receiptUrl !== null ? existing.receiptUrl : "";
    for (const p of people) paidBy.append(el("option", { value: p.id }, p.name));
    paidBy.value = existing ? existing.paidBy : elgine.id;
    splitType.value = existing ? existing.splitType : "equal";
    if (existing) {
      for (const p of people) {
        const has = Object.prototype.hasOwnProperty.call(existing.shares, p.id);
        checked[p.id] = existing.splitType === "equal" && has;
        shares[p.id] = existing.splitType === "exact" && has ? centsToInput(existing.shares[p.id]) : "";
      }
    }

    let shownType: string | null = null;
    const boxes = new Map<string, HTMLInputElement>();

    function syncSplit(): void {
      for (const [pid, input] of boxes) {
        if (shownType === "equal") checked[pid] = input.checked;
        else if (shownType === "exact") shares[pid] = input.value;
      }
    }

    function buildSplit(): void {
      const type = splitType.value;
      boxes.clear();
      splitBox.replaceChildren();
      for (const p of people) {
        if (type === "equal") {
          const cb = el("input", { t: `field-participant-${p.id}`, type: "checkbox" });
          cb.checked = !!checked[p.id];
          boxes.set(p.id, cb);
          splitBox.append(el("label", { cls: "check" }, cb, el("span", {}, p.name)));
        } else {
          const inp = el("input", {
            t: `field-share-${p.id}`,
            type: "text",
            inputmode: "decimal",
            autocomplete: "off",
          });
          inp.value = shares[p.id] ?? "";
          boxes.set(p.id, inp);
          splitBox.append(field(p.name, inp));
        }
      }
      shownType = type;
    }
    buildSplit();

    splitType.addEventListener("change", () => {
      syncSplit();
      buildSplit();
    });

    const newName = el("input", {
      t: "add-person-name",
      type: "text",
      autocomplete: "off",
      placeholder: "New person",
    });
    const addPersonBtn = button("add-person-submit", "Add person", "btn small secondary");
    addPersonBtn.addEventListener("click", () => {
      eb.clear();
      syncSplit();
      try {
        const p = L().addPerson(newName.value);
        persist();
        people = L().listPeople();
        checked[p.id] = false;
        shares[p.id] = "";
        paidBy.append(el("option", { value: p.id }, p.name));
        buildSplit();
        newName.value = "";
      } catch (err) {
        const code = errorCode(err);
        if (!code) throw err;
        eb.show(messageFor(code));
      }
    });

    const submit = button("form-submit", expenseId === null ? "Save expense" : "Save changes");
    submit.addEventListener("click", () => {
      eb.clear();
      const amt = parseAmount(amount.value);
      if (!amt.ok) return eb.show(messageFor(amt.code));
      syncSplit();
      let split: SplitInput;
      if (splitType.value === "exact") {
        const map: Record<string, number> = {};
        for (const p of people) {
          const rawShare = (shares[p.id] ?? "").trim();
          if (rawShare === "") continue;
          const r = parseAmount(rawShare);
          if (!r.ok) return eb.show(messageFor(r.code));
          map[p.id] = r.cents;
        }
        if (Object.keys(map).length === 0) return eb.show(messageFor("INVALID_SPLIT"));
        split = { type: "exact", shares: map };
      } else {
        split = { type: "equal", participants: people.filter((p) => checked[p.id]).map((p) => p.id) };
      }
      const input: ExpenseInput = {
        description: description.value,
        amountCents: amt.cents,
        paidBy: paidBy.value,
        date: date.value,
        receiptUrl: receipt.value,
        split,
      };
      try {
        if (expenseId === null) L().addExpense(input);
        else L().updateExpense(expenseId, input);
      } catch (err) {
        const code = errorCode(err);
        if (!code) throw err;
        return eb.show(messageFor(code));
      }
      persist();
      navigate(expenseId === null ? "#/" : "#/history");
    });

    return el(
      "section",
      { cls: "screen" },
      el("h1", {}, expenseId === null ? "Add expense" : "Edit expense"),
      field("Description", description),
      field("Amount", amount),
      field("Paid by", paidBy),
      field("Date", date),
      field("Receipt link (optional)", receipt),
      field("Split", splitType),
      splitBox,
      el("div", { cls: "add-person" }, newName, addPersonBtn),
      eb.host,
      el("div", { cls: "actions" }, submit, link("form-cancel", "#/", "Cancel", "btn secondary")),
    );
  }

  function paymentFormScreen(r: Extract<Route, { name: "payment-new" }>): HTMLElement {
    const lg = L();
    const people = lg.listPeople();
    const ids = new Set(people.map((p) => p.id));
    const eb = errorBox();
    const from = el("select", { t: "field-from" });
    const to = el("select", { t: "field-to" });
    for (const p of people) {
      from.append(el("option", { value: p.id }, p.name));
      to.append(el("option", { value: p.id }, p.name));
    }
    const amount = el("input", { t: "field-amount", type: "text", inputmode: "decimal", autocomplete: "off" });
    const date = el("input", { t: "field-date", type: "date" });
    const note = el("input", { t: "field-note", type: "text", autocomplete: "off" });
    from.value = r.from !== null && ids.has(r.from) ? r.from : lg.findPersonByName("Celine")!.id;
    to.value = r.to !== null && ids.has(r.to) ? r.to : lg.findPersonByName("Elgine")!.id;
    amount.value = r.amountCents !== null ? centsToInput(r.amountCents) : "";
    date.value = todayLocal(deps.now());
    note.value = "";

    const submit = button("form-submit", "Save payment");
    submit.addEventListener("click", () => {
      eb.clear();
      const amt = parseAmount(amount.value);
      if (!amt.ok) return eb.show(messageFor(amt.code));
      try {
        L().addSettlement({
          from: from.value,
          to: to.value,
          amountCents: amt.cents,
          date: date.value,
          note: note.value,
        });
      } catch (err) {
        const code = errorCode(err);
        if (!code) throw err;
        return eb.show(messageFor(code));
      }
      persist();
      navigate("#/");
    });

    return el(
      "section",
      { cls: "screen" },
      el("h1", {}, "Record payment"),
      field("From", from),
      field("To", to),
      field("Amount", amount),
      field("Date", date),
      field("Note (optional)", note),
      eb.host,
      el("div", { cls: "actions" }, submit, link("form-cancel", "#/", "Cancel", "btn secondary")),
    );
  }

  function backupScreen(): HTMLElement {
    const lg = L();
    const eb = errorBox();
    const text = exportText(lg);
    const exportArea = el("textarea", { t: "export-text", readonly: "", rows: "8", cls: "mono" });
    exportArea.value = text;
    const download = el(
      "a",
      {
        t: "export-download",
        cls: "btn",
        download: exportFilename(deps.now()),
        href: "data:application/json;charset=utf-8," + encodeURIComponent(text),
      },
      "Download backup",
    );
    const file = el("input", { t: "import-file", type: "file", accept: "application/json,.json" });
    const importText = el("textarea", {
      t: "import-text",
      rows: "6",
      cls: "mono",
      placeholder: "Paste backup JSON",
    });
    const confirmHost = el("div");
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      const content = await f.text();
      if (!mounted) return;
      importText.value = content;
    });
    const submit = button("import-submit", "Import");
    submit.addEventListener("click", () => {
      eb.clear();
      confirmHost.replaceChildren();
      const res = parseBackup(importText.value);
      if (!res.ok) return eb.show(messageFor(res.code));
      const yes = button("import-confirm-yes", "Yes, replace", "btn danger");
      const no = button("import-confirm-no", "No", "btn secondary");
      no.addEventListener("click", () => confirmHost.replaceChildren());
      yes.addEventListener("click", () => {
        ledger = res.ledger;
        persist();
        navigate("#/");
      });
      confirmHost.replaceChildren(
        el("div", { t: "import-confirm", cls: "confirm" }, el("p", {}, "Replace all current data?"), yes, no),
      );
    });
    return el(
      "section",
      { cls: "screen" },
      backLink(),
      el("h1", {}, "Backup"),
      el("h2", {}, "Export"),
      exportArea,
      download,
      el("h2", {}, "Import"),
      field("Backup file", file),
      importText,
      eb.host,
      submit,
      confirmHost,
    );
  }

  // ---------- render ----------

  function render(): void {
    if (!mounted) return;
    const route = parseRoute(window.location.hash);
    const key = JSON.stringify(route);
    if (key !== lastKey) expanded = new Set();
    lastKey = key;
    let screen: HTMLElement;
    if (corruptRaw !== null) {
      screen = corruptScreen();
    } else {
      switch (route.name) {
        case "dashboard":
          screen = dashboardScreen();
          break;
        case "breakdown":
          screen = breakdownScreen(route.debtorId, route.creditorId);
          break;
        case "history":
          screen = historyScreen();
          break;
        case "expense-new":
          screen = expenseFormScreen(null);
          break;
        case "expense-edit":
          screen = expenseFormScreen(route.expenseId);
          break;
        case "payment-new":
          screen = paymentFormScreen(route);
          break;
        case "backup":
          screen = backupScreen();
          break;
        default:
          screen = notFoundScreen();
      }
    }
    const banner = el("div", { t: "save-error-host" }, ...saveBanner());
    root.replaceChildren(banner, el("main", { cls: "app" }, screen));
  }

  function onHashChange(): void {
    if (!mounted) return;
    if (corruptRaw === null) {
      const route = parseRoute(window.location.hash);
      const formRoute =
        route.name === "expense-new" ||
        route.name === "expense-edit" ||
        route.name === "payment-new" ||
        route.name === "backup";
      // A duplicate hashchange for a form screen must not wipe what the user typed.
      if (formRoute && JSON.stringify(route) === lastKey) return;
    }
    render();
  }

  window.addEventListener("hashchange", onHashChange);
  render();

  return {
    unmount() {
      mounted = false;
      window.removeEventListener("hashchange", onHashChange);
      root.replaceChildren();
    },
  };
}
