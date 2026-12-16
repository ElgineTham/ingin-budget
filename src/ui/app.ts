import { Ledger, LedgerError } from "../ledger";
import type { Expense, ExpenseInput, Person, Settlement, SplitInput } from "../ledger";
import { CACHE_KEY, isValidPasscode } from "./api";
import type { Api, ApiAction, ApiResult, BackupMeta } from "./api";
import { formatDate, todayLocal } from "./dates";
import { messageFor } from "./messages";
import type { MessageCode } from "./messages";
import { centsToInput, formatCents, formatSignedCents, parseAmount } from "./money";
import { parseRoute } from "./routes";
import type { Route } from "./routes";
import { MEMBERS, STORAGE_KEY, loadLedger, saveLedger } from "./storage";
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

function personKey(name: string): "elgine" | "celine" | "other" {
  const n = name.trim().toLowerCase();
  return n === "elgine" ? "elgine" : n === "celine" ? "celine" : "other";
}

function initialOf(name: string): string {
  const first = Array.from(name.trim())[0] ?? "";
  return first.toUpperCase();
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
  deps: { store: KeyValueStore; now: () => Date; api?: Api },
): { unmount(): void } {
  const { store } = deps;
  const api = deps.api;
  const sync = api !== undefined;
  let ledger: Ledger | null = null;
  let corruptRaw: string | null = null;
  let saveFailed = false;
  let mounted = true;
  let lastKey: string | null = null;
  let expanded = new Set<string>();
  let enterId: string | null = null;

  // Sync-mode state.
  type Mode = "passcode" | "loading" | "load-error" | "app";
  let mode: Mode = "app";
  let passcodeError: string | null = null;
  let loadErrorCode: MessageCode = "NETWORK";
  let currentVersion = 0;
  let offline = false;
  let loadInFlight = false;
  let epoch = 0;

  // Backups screen state (sync mode only).
  type BackupsState =
    | { status: "loading" }
    | { status: "error"; code: MessageCode }
    | { status: "ok"; list: BackupMeta[] };
  let backupsState: BackupsState = { status: "loading" };
  let backupsActive = false;
  let backupsToken = 0;
  let backupsConfirmId: string | null = null;

  if (!sync) {
    const initial = loadLedger(store);
    if (initial.status === "ok") ledger = initial.ledger;
    else corruptRaw = initial.raw;
  }

  function hasMembers(l: Ledger): boolean {
    return MEMBERS.every((n) => l.findPersonByName(n) !== null);
  }

  function readCache(): { version: number; ledger: Ledger } | null {
    try {
      const raw = store.getItem(CACHE_KEY);
      if (typeof raw !== "string") return null;
      const parsed = JSON.parse(raw) as { version?: unknown; data?: unknown } | null;
      if (parsed === null || typeof parsed !== "object" || typeof parsed.version !== "number") return null;
      const l = Ledger.fromJSON(parsed.data);
      if (!hasMembers(l)) return null;
      return { version: parsed.version, ledger: l };
    } catch {
      return null;
    }
  }

  // Applies a successful result if it is not older than what we hold. No rendering.
  function applyResult(res: Extract<ApiResult, { ok: true }>): boolean {
    if (res.version < currentVersion) return false;
    currentVersion = res.version;
    ledger = res.ledger;
    offline = false;
    try {
      store.setItem(CACHE_KEY, JSON.stringify({ version: res.version, data: res.ledger.toJSON() }));
    } catch {
      // ignore cache write failures
    }
    updateBanner();
    return true;
  }

  function syncBanner(): Node[] {
    return sync && offline && mode === "app"
      ? [el("div", { t: "sync-banner", cls: "banner", role: "alert" }, messageFor("OFFLINE"))]
      : [];
  }

  function updateBanner(): void {
    const host = root.querySelector('[data-testid="sync-banner-host"]');
    if (host) host.replaceChildren(...syncBanner());
  }

  function showPasscodeScreen(error: string | null): void {
    epoch++;
    loadInFlight = false;
    ledger = null;
    currentVersion = 0;
    offline = false;
    mode = "passcode";
    passcodeError = error;
    render();
  }

  function handleUnauthorized(): void {
    api!.clearPasscode();
    showPasscodeScreen(messageFor("UNAUTHORIZED"));
  }

  function isFormRoute(): boolean {
    const r = parseRoute(window.location.hash);
    return r.name === "expense-new" || r.name === "expense-edit" || r.name === "payment-new";
  }

  async function startLoad(): Promise<void> {
    if (loadInFlight) return;
    loadInFlight = true;
    const ep = epoch;
    const res = await api!.load();
    if (ep === epoch) loadInFlight = false;
    if (!mounted || ep !== epoch) return;
    if (res.ok) {
      if (!applyResult(res)) return;
      if (mode !== "app") {
        mode = "app";
        passcodeError = null;
        render();
      } else if (!isFormRoute()) {
        render();
      }
      return;
    }
    if (res.code === "UNAUTHORIZED") return handleUnauthorized();
    if (mode === "app" && ledger !== null) {
      offline = true;
      updateBanner();
    } else {
      mode = "load-error";
      loadErrorCode = res.code;
      render();
    }
  }

  // Runs an api.act call for a button. Returns true when it succeeded and was applied.
  async function runAct(
    action: ApiAction,
    btn: HTMLButtonElement,
    eb: ErrorBox,
    onOk: () => void,
    onFail?: () => void,
  ): Promise<void> {
    if (btn.disabled) return;
    btn.disabled = true;
    const ep = epoch;
    const res = await api!.act(action);
    if (!mounted || ep !== epoch) return;
    if (res.ok) {
      applyResult(res);
      btn.disabled = false;
      onOk();
      return;
    }
    if (res.code === "UNAUTHORIZED") return handleUnauthorized();
    btn.disabled = false;
    if (onFail) onFail();
    eb.show(messageFor(res.code === "NETWORK" ? "NETWORK_ACTION" : res.code));
  }

  function onEnter(input: HTMLElement, btn: () => HTMLButtonElement): void {
    input.setAttribute("enterkeyhint", "go");
    input.addEventListener("keydown", (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key !== "Enter" || e.isComposing === true) return;
      e.preventDefault();
      const b = btn();
      if (!b.disabled) b.click();
    });
  }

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
      { t: testid, href, cls: "row", "data-person": personKey(name) },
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
        "data-sign": summary.balanceCents > 0 ? "positive" : summary.balanceCents < 0 ? "negative" : "zero",
        "data-len": String(Array.from(formatSignedCents(summary.balanceCents)).length),
      },
      formatSignedCents(summary.balanceCents),
    );
    const status = el(
      "span",
      {
        t: `person-status-${p.id}`,
        cls: "status",
        "data-sign": summary.balanceCents > 0 ? "positive" : summary.balanceCents < 0 ? "negative" : "zero",
      },
      summary.balanceCents > 0 ? "is owed in total" : summary.balanceCents < 0 ? "owes in total" : "all square",
    );
    const card = el(
      "div",
      {
        t: `person-card-${p.id}`,
        cls: "card",
        "data-person": personKey(p.name),
        "data-initial": initialOf(p.name),
      },
      el("div", { cls: "card-head" }, toggle, balance, status),
    );
    toggle.addEventListener("click", () => {
      if (expanded.has(p.id)) expanded.delete(p.id);
      else {
        expanded.add(p.id);
        enterId = p.id;
      }
      try {
        render();
      } finally {
        enterId = null;
      }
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
      const detailsAttrs: Attrs = { t: `person-details-${p.id}`, cls: "details" };
      if (enterId === p.id) detailsAttrs["data-enter"] = "";
      card.append(el("div", detailsAttrs, pay, req));
    }
    return card;
  }

  function dashboardScreen(): HTMLElement {
    const lg = L();
    const titleRow = el("div", { cls: "title-row" }, el("h1", {}, "Ingin Budget"));
    if (sync) {
      const refresh = button("sync-refresh", "Refresh", "btn secondary quiet");
      refresh.addEventListener("click", () => {
        void startLoad();
      });
      titleRow.append(refresh);
    }
    const screen = el("section", { cls: "screen has-tabs" }, titleRow);
    for (const name of MEMBERS) {
      const p = lg.findPersonByName(name);
      if (!p) continue;
      screen.append(personCard(p));
    }
    if (lg.listExpenses().length === 0 && lg.listSettlements().length === 0) {
      screen.append(el("p", { t: "dashboard-hint", cls: "hint section" }, "Add your first expense to see who owes whom."));
    }
    screen.append(
      el(
        "div",
        { cls: "action-row" },
        link("nav-record-payment", "#/payment/new", "Record payment", "btn secondary"),
        link("nav-add-expense", "#/expense/new", "Add expense", "btn primary"),
      ),
    );
    return screen;
  }

  function breakdownScreen(debtorId: string, creditorId: string): HTMLElement {
    const lg = L();
    const ids = new Set(lg.listPeople().map((p) => p.id));
    if (debtorId === creditorId || !ids.has(debtorId) || !ids.has(creditorId)) return notFoundScreen();
    let bd = lg.getBreakdown(debtorId, creditorId);
    if (bd.totalCents < 0) {
      [debtorId, creditorId] = [creditorId, debtorId];
      bd = lg.getBreakdown(debtorId, creditorId);
    }
    const dName = lg.getPerson(debtorId).name;
    const cName = lg.getPerson(creditorId).name;
    const screen = el(
      "section",
      { cls: "screen" },
      backLink(),
      el(
        "h1",
        { t: "breakdown-title" },
        `${lg.getPerson(debtorId).name} owes ${lg.getPerson(creditorId).name}`,
      ),
      el(
        "p",
        {
          t: "breakdown-total",
          cls: "big",
          "data-creditor": personKey(lg.getPerson(creditorId).name),
        },
        formatCents(bd.totalCents),
      ),
      el(
        "p",
        { t: "breakdown-explain", cls: "hint" },
        `Plus is in ${dName}'s favor, minus is in ${cName}'s favor. Together they make what ${dName} owes.`,
      ),
    );
    if (bd.totalCents === 0 && bd.items.length > 0) {
      screen.append(el("p", { t: "breakdown-settled", cls: "hint" }, "All settled."));
    }
    if (bd.items.length === 0) {
      screen.append(el("p", { t: "breakdown-empty", cls: "empty" }, "No history yet"));
    }
    for (const it of bd.items) {
      if (it.kind === "expense") {
        const byDebtor = it.paidBy === debtorId;
        const item = el(
          "div",
          {
            t: `breakdown-item-${it.expenseId}`,
            cls: "item",
            "data-effect": it.effectCents > 0 ? "plus" : "minus",
          },
          el("span", { t: "item-date", cls: "item-date" }, formatDate(it.date)),
          el("span", { t: "item-label", cls: "item-label" }, it.description),
          el(
            "span",
            { t: "item-amount", cls: "item-amount" },
            (byDebtor ? "+" : "-") + formatCents(it.shareCents),
          ),
          el(
            "span",
            { t: "item-detail", cls: "item-detail" },
            `Share of ${formatCents(it.expenseAmountCents)}, paid by ${byDebtor ? dName : cName}`,
          ),
        );
        if (it.note !== null) {
          item.append(el("span", { t: "item-note", cls: "item-note" }, it.note));
        }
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
        const fromCreditor = it.from === creditorId;
        const item = el(
          "div",
          {
            t: `breakdown-item-${it.settlementId}`,
            cls: "item settlement",
            "data-effect": it.effectCents > 0 ? "plus" : "minus",
          },
          el("span", { t: "item-date", cls: "item-date" }, formatDate(it.date)),
          el(
            "span",
            { t: "item-label", cls: "item-label" },
            fromCreditor ? `Payment from ${cName}` : "Payment",
          ),
          el(
            "span",
            { t: "item-amount", cls: "item-amount" },
            (fromCreditor ? "-" : "+") + formatCents(it.amountCents),
          ),
        );
        if (it.note !== null) item.append(el("span", { t: "item-note", cls: "item-note" }, it.note));
        screen.append(item);
      }
    }
    if (bd.totalCents > 0) {
      screen.append(
        link(
          "breakdown-pay-link",
          `#/payment/new?from=${debtorId}&to=${creditorId}&amount=${bd.totalCents}`,
          "Record a payment",
          "btn secondary",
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
    const rowNote = (e ?? s)!.note;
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
        if (sync) {
          void runAct(
            e ? { action: "deleteExpense", id } : { action: "deleteSettlement", id },
            yes,
            eb,
            () => render(),
            () => confirmHost.replaceChildren(),
          );
          return;
        }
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
      {
        t: `history-row-${id}`,
        cls: "history-row",
        "data-kind": e ? "expense" : "payment",
        "data-person": personKey(lg.getPerson(e ? e.paidBy : s!.from).name),
      },
      el(
        "div",
        { cls: "history-main" },
        el("span", { t: "row-date", cls: "row-date" }, formatDate(date)),
        el("span", { t: "row-label", cls: "row-label" }, label),
        ...(rowNote !== null ? [el("span", { t: "row-note", cls: "row-note" }, rowNote)] : []),
        el("span", { t: "row-amount", cls: "row-amount" }, formatCents(cents)),
      ),
      actions,
      confirmHost,
    );
  }

  function historyScreen(): HTMLElement {
    const lg = L();
    const eb = errorBox();
    const screen = el("section", { cls: "screen has-tabs" }, el("h1", {}, "History"), eb.host);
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

    const description = el("input", {
      t: "field-description",
      type: "text",
      autocomplete: "off",
      placeholder: "What was it for?",
    });
    const amount = el("input", {
      t: "field-amount",
      type: "text",
      inputmode: "decimal",
      autocomplete: "off",
      placeholder: "0.00",
    });
    const paidBy = el("select", { t: "field-paid-by" });
    const date = el("input", { t: "field-date", type: "date" });
    const receipt = el("input", {
      t: "field-receipt",
      type: "text",
      autocomplete: "off",
      placeholder: "Paste a link to a photo or PDF",
    });
    const note = el("input", {
      t: "field-note",
      type: "text",
      autocomplete: "off",
      placeholder: "e.g. Paid with the joint card",
    });
    const splitHint = el("p", { t: "split-hint", cls: "hint" });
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
    note.value = existing && existing.note !== null ? existing.note : "";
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
    const previews = new Map<string, HTMLElement>();
    let remaining: HTMLElement | null = null;

    // Read-only helpers: patch text in place, never touch inputs.
    function refreshPreviews(): void {
      let out: Record<string, number> | null = null;
      const amt = parseAmount(amount.value);
      if (amt.ok) {
        const parts = people.filter((p) => boxes.get(p.id)?.checked).map((p) => p.id);
        try {
          const copy = Ledger.fromJSON(L().toJSON());
          out = copy.addExpense({
            description: "x",
            amountCents: amt.cents,
            paidBy: paidBy.value,
            date: "2000-01-01",
            receiptUrl: "",
            split: { type: "equal", participants: parts },
          }).shares;
        } catch {
          out = null;
        }
      }
      for (const [pid, node] of previews) {
        node.textContent =
          out !== null && Object.prototype.hasOwnProperty.call(out, pid) ? formatCents(out[pid]) : "";
      }
    }

    function refreshRemaining(): void {
      if (remaining === null) return;
      let text = "";
      let state = "empty";
      const amt = parseAmount(amount.value);
      if (amt.ok) {
        let sum = 0;
        let okAll = true;
        for (const input of boxes.values()) {
          if (input.value.trim() === "") continue;
          const r = parseAmount(input.value);
          if (!r.ok) {
            okAll = false;
            break;
          }
          sum += r.cents;
        }
        if (okAll) {
          const diff = amt.cents - sum;
          if (diff > 0) {
            text = formatCents(diff) + " left to assign";
            state = "left";
          } else if (diff < 0) {
            text = formatCents(-diff) + " too much";
            state = "over";
          } else {
            text = "Adds up";
            state = "ok";
          }
        }
      }
      remaining.textContent = text;
      remaining.setAttribute("data-state", state);
    }

    function refreshHints(): void {
      if (splitType.value === "equal") {
        splitHint.textContent = "Tick everyone who shared it. It's split evenly.";
        refreshPreviews();
      } else {
        splitHint.textContent = "Enter each person's share.";
        refreshRemaining();
      }
    }

    function syncSplit(): void {
      for (const [pid, input] of boxes) {
        if (shownType === "equal") checked[pid] = input.checked;
        else if (shownType === "exact") shares[pid] = input.value;
      }
    }

    function buildSplit(): void {
      const type = splitType.value;
      boxes.clear();
      previews.clear();
      remaining = null;
      splitBox.replaceChildren();
      for (const p of people) {
        if (type === "equal") {
          const cb = el("input", { t: `field-participant-${p.id}`, type: "checkbox" });
          cb.checked = !!checked[p.id];
          cb.addEventListener("change", refreshHints);
          boxes.set(p.id, cb);
          const pv = el("span", { t: `share-preview-${p.id}`, cls: "share-preview" });
          previews.set(p.id, pv);
          splitBox.append(
            el("label", { cls: "check", "data-person": personKey(p.name) }, cb, el("span", { cls: "check-name" }, p.name), pv),
          );
        } else {
          const inp = el("input", {
            t: `field-share-${p.id}`,
            type: "text",
            inputmode: "decimal",
            autocomplete: "off",
            placeholder: "0.00",
          });
          inp.value = shares[p.id] ?? "";
          inp.addEventListener("input", refreshHints);
          onEnter(inp, () => submit);
          boxes.set(p.id, inp);
          splitBox.append(field(p.name, inp));
        }
      }
      if (type === "exact") {
        remaining = el("p", { t: "split-remaining", cls: "hint", "data-state": "empty" });
        splitBox.append(remaining);
      }
      shownType = type;
      refreshHints();
    }
    buildSplit();
    amount.addEventListener("input", refreshHints);
    paidBy.addEventListener("change", refreshHints);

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
    onEnter(newName, () => addPersonBtn);
    onEnter(description, () => submit);
    onEnter(amount, () => submit);
    onEnter(receipt, () => submit);
    onEnter(note, () => submit);
    addPersonBtn.addEventListener("click", () => {
      eb.clear();
      syncSplit();
      if (sync) {
        const typed = newName.value;
        void runAct(
          { action: "addPerson", name: typed },
          addPersonBtn,
          eb,
          () => {
            people = L().listPeople();
            const known = new Set(Array.from(paidBy.options).map((o) => o.value));
            for (const p of people) {
              if (!(p.id in checked)) checked[p.id] = false;
              if (!(p.id in shares)) shares[p.id] = "";
              if (!known.has(p.id)) paidBy.append(el("option", { value: p.id }, p.name));
            }
            buildSplit();
            newName.value = "";
          },
        );
        return;
      }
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

    const submit = button("form-submit", expenseId === null ? "Save expense" : "Save changes", "btn primary");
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
        ...(note.value === "" ? {} : { note: note.value }),
        split,
      };
      if (sync) {
        void runAct(
          expenseId === null
            ? { action: "addExpense", input }
            : { action: "updateExpense", id: expenseId, input },
          submit,
          eb,
          () => navigate(expenseId === null ? "#/" : "#/history"),
        );
        return;
      }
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
      { cls: "screen has-dock" },
      el("h1", {}, expenseId === null ? "Add expense" : "Edit expense"),
      field("Description", description),
      field("Amount", amount),
      field("Paid by", paidBy),
      field("Date", date),
      field("Receipt link (optional)", receipt),
      field("Note (optional)", note),
      field("Split", splitType),
      splitHint,
      splitBox,
      el("div", { cls: "add-person" }, newName, addPersonBtn),
      eb.host,
      el("div", { cls: "actions dock" }, submit, link("form-cancel", "#/", "Cancel", "btn secondary")),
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
    const amount = el("input", {
      t: "field-amount",
      type: "text",
      inputmode: "decimal",
      autocomplete: "off",
      placeholder: "0.00",
    });
    const date = el("input", { t: "field-date", type: "date" });
    const note = el("input", { t: "field-note", type: "text", autocomplete: "off", placeholder: "e.g. Venmo or cash" });
    const hint = el("p", { t: "payment-hint", cls: "hint" });
    function refreshHint(): void {
      let text = "";
      if (from.value !== to.value) {
        try {
          const owed = lg.amountOwed(from.value, to.value);
          const f = lg.getPerson(from.value).name;
          const t = lg.getPerson(to.value).name;
          text = owed > 0 ? `${f} owes ${t} ${formatCents(owed)} right now.` : `${f} doesn't owe ${t} anything right now.`;
        } catch {
          text = "";
        }
      }
      hint.textContent = text;
    }
    from.value = r.from !== null && ids.has(r.from) ? r.from : lg.findPersonByName("Celine")!.id;
    to.value = r.to !== null && ids.has(r.to) ? r.to : lg.findPersonByName("Elgine")!.id;
    amount.value = r.amountCents !== null ? centsToInput(r.amountCents) : "";
    date.value = todayLocal(deps.now());
    note.value = "";
    refreshHint();
    from.addEventListener("change", refreshHint);
    to.addEventListener("change", refreshHint);

    const submit = button("form-submit", "Save payment", "btn primary");
    onEnter(amount, () => submit);
    onEnter(note, () => submit);
    submit.addEventListener("click", () => {
      eb.clear();
      const amt = parseAmount(amount.value);
      if (!amt.ok) return eb.show(messageFor(amt.code));
      if (sync) {
        void runAct(
          {
            action: "addSettlement",
            input: {
              from: from.value,
              to: to.value,
              amountCents: amt.cents,
              date: date.value,
              note: note.value,
            },
          },
          submit,
          eb,
          () => navigate("#/"),
        );
        return;
      }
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
      { cls: "screen has-dock" },
      el("h1", {}, "Record payment"),
      field("From", from),
      field("To", to),
      hint,
      field("Amount", amount),
      field("Date", date),
      field("Note (optional)", note),
      eb.host,
      el("div", { cls: "actions dock" }, submit, link("form-cancel", "#/", "Cancel", "btn secondary")),
    );
  }

  function formatBackupTime(savedAt: string): string {
    return new Date(savedAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function plural(n: number, one: string, many: string): string {
    return `${n} ${n === 1 ? one : many}`;
  }

  function backupRow(m: BackupMeta, screen: HTMLElement, eb: ErrorBox): HTMLElement {
    const restore = button(`backup-restore-${m.id}`, "Restore", "btn small secondary");
    const row = el(
      "div",
      { t: `backup-row-${m.id}`, cls: "backup-row" },
      el("span", { t: `backup-time-${m.id}`, cls: "backup-time" }, formatBackupTime(m.savedAt)),
      el("span", { t: `backup-label-${m.id}`, cls: "backup-label" }, m.label),
      el(
        "span",
        { t: `backup-detail-${m.id}`, cls: "backup-detail" },
        `${plural(m.expenseCount, "expense", "expenses")}, ${plural(m.paymentCount, "payment", "payments")}`,
      ),
      restore,
    );
    function closeConfirms(): void {
      for (const c of Array.from(screen.querySelectorAll('[data-testid="backup-confirm"]'))) c.remove();
      backupsConfirmId = null;
    }
    function openConfirm(): void {
      closeConfirms();
      backupsConfirmId = m.id;
      const yes = button("backup-confirm-yes", "Yes, restore", "btn small danger");
      const no = button("backup-confirm-no", "No", "btn small secondary");
      no.addEventListener("click", closeConfirms);
      yes.addEventListener("click", () => {
        eb.clear();
        void runAct(
          { action: "restoreBackup", id: m.id },
          yes,
          eb,
          () => {
            backupsConfirmId = null;
            navigate("#/");
          },
          closeConfirms,
        );
      });
      row.append(
        el(
          "div",
          { t: "backup-confirm", cls: "confirm" },
          el("p", {}, "Replace the shared ledger with this backup? You can undo it by restoring a newer one."),
          no,
          yes,
        ),
      );
    }
    restore.addEventListener("click", openConfirm);
    if (backupsConfirmId === m.id) openConfirm();
    return row;
  }

  function backupScreen(): HTMLElement {
    if (!sync) {
      return el(
        "section",
        { cls: "screen has-tabs" },
        el("h1", {}, "Backups"),
        el("p", { t: "backups-unavailable", cls: "empty" }, "Backups are only available in the shared app."),
      );
    }
    const eb = errorBox();
    const screen = el(
      "section",
      { cls: "screen has-tabs" },
      el("h1", {}, "Backups"),
      el("p", { t: "backups-explain", cls: "hint" }, "A copy is saved after every change. The last 100 are kept."),
      eb.host,
    );
    const st = backupsState;
    if (st.status === "loading") {
      screen.append(el("p", { t: "backups-loading", cls: "empty" }, "Loading backups..."));
    } else if (st.status === "error") {
      screen.append(el("div", { t: "backups-error", cls: "error", role: "alert" }, messageFor(st.code)));
    } else if (st.list.length === 0) {
      screen.append(el("p", { t: "backups-empty", cls: "empty" }, "No backups yet."));
    } else {
      for (const m of st.list) screen.append(backupRow(m, screen, eb));
    }
    const lock = button("lock-button", "Lock", "btn secondary lock");
    lock.addEventListener("click", () => {
      api!.clearPasscode();
      try {
        store.removeItem(CACHE_KEY);
      } catch {
        // ignore
      }
      showPasscodeScreen(null);
    });
    screen.append(lock);
    return screen;
  }

  async function loadBackups(): Promise<void> {
    const token = ++backupsToken;
    backupsState = { status: "loading" };
    backupsConfirmId = null;
    const res = await api!.listBackups();
    if (!mounted || token !== backupsToken) return;
    if (!res.ok) {
      if (res.code === "UNAUTHORIZED") return handleUnauthorized();
      backupsState = { status: "error", code: res.code };
    } else {
      backupsState = { status: "ok", list: res.backups };
    }
    render();
  }

  function tabBar(route: Route): HTMLElement {
    const tab = (testid: string, href: string, text: string, current: boolean): HTMLAnchorElement => {
      const a = link(testid, href, text, "tab");
      if (current) a.setAttribute("aria-current", "page");
      return a;
    };
    return el(
      "nav",
      { t: "tab-bar", cls: "tab-bar" },
      tab("nav-home", "#/", "Home", route.name === "dashboard"),
      tab("nav-history", "#/history", "History", route.name === "history"),
      tab("nav-backup", "#/backup", "Backups", route.name === "backup"),
    );
  }

  // ---------- sync screens

  function passcodeScreen(): HTMLElement {
    const input = el("input", {
      t: "passcode-input",
      type: "password",
      autocomplete: "off",
    });
    const submit = button("passcode-submit", "Unlock", "btn primary");
    onEnter(input, () => submit);
    const eb = el("div", { cls: "error-host" });
    if (passcodeError !== null) {
      eb.append(el("div", { t: "passcode-error", cls: "error", role: "alert" }, passcodeError));
    }
    submit.addEventListener("click", () => {
      if (submit.disabled) return;
      const value = input.value;
      if (!isValidPasscode(value)) {
        eb.replaceChildren(
          el("div", { t: "passcode-error", cls: "error", role: "alert" }, messageFor("UNAUTHORIZED")),
        );
        return;
      }
      api!.setPasscode(value);
      void startLoad();
    });
    return el(
      "section",
      { t: "passcode-screen", cls: "screen" },
      el("h1", {}, "Ingin Budget"),
      field("Passcode", input),
      eb,
      submit,
    );
  }

  function loadingScreen(): HTMLElement {
    return el("section", { cls: "screen" }, el("p", { t: "loading" }, "Loading..."));
  }

  function loadErrorScreen(): HTMLElement {
    const retry = button("load-retry", "Try again", "btn secondary");
    retry.addEventListener("click", () => {
      void startLoad();
    });
    return el(
      "section",
      { cls: "screen" },
      el("p", { t: "load-error", cls: "error" }, messageFor(loadErrorCode)),
      retry,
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
    const inBackups = sync && mode === "app" && corruptRaw === null && route.name === "backup";
    if (!inBackups) {
      if (backupsActive) backupsToken++;
      backupsActive = false;
    } else if (!backupsActive) {
      backupsActive = true;
      void loadBackups();
    }
    if (sync && mode === "passcode") {
      screen = passcodeScreen();
    } else if (sync && mode === "loading") {
      screen = loadingScreen();
    } else if (sync && mode === "load-error") {
      screen = loadErrorScreen();
    } else if (corruptRaw !== null) {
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
    const main = el("main", { cls: "app" }, screen);
    const tabs = screen.classList.contains("has-tabs") ? [tabBar(route)] : [];
    if (sync) root.replaceChildren(banner, el("div", { t: "sync-banner-host" }, ...syncBanner()), main, ...tabs);
    else root.replaceChildren(banner, main, ...tabs);
  }

  function onHashChange(): void {
    if (!mounted) return;
    if (sync && mode !== "app") return;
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

  function onVisibility(): void {
    if (!mounted || mode === "passcode") return;
    if (document.visibilityState === "visible") void startLoad();
  }

  window.addEventListener("hashchange", onHashChange);
  if (sync) {
    document.addEventListener("visibilitychange", onVisibility);
    if (!api!.hasPasscode()) {
      mode = "passcode";
      render();
    } else {
      const cached = readCache();
      if (cached) {
        ledger = cached.ledger;
        currentVersion = cached.version;
        mode = "app";
      } else {
        mode = "loading";
      }
      render();
      void startLoad();
    }
  } else {
    render();
  }

  return {
    unmount() {
      mounted = false;
      window.removeEventListener("hashchange", onHashChange);
      document.removeEventListener("visibilitychange", onVisibility);
      root.replaceChildren();
    },
  };
}
