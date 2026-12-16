export const MAX_AMOUNT_CENTS = 100_000_000;

export type LedgerErrorCode =
  | "INVALID_NAME" | "DUPLICATE_NAME" | "UNKNOWN_PERSON" | "SAME_PERSON"
  | "INVALID_DESCRIPTION" | "INVALID_AMOUNT" | "INVALID_DATE" | "INVALID_URL"
  | "INVALID_SPLIT" | "INVALID_NOTE" | "OVERPAYMENT"
  | "UNKNOWN_EXPENSE" | "UNKNOWN_SETTLEMENT" | "INVALID_DATA";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  constructor(code: LedgerErrorCode, message?: string) {
    super(message ?? code);
    this.name = "LedgerError";
    this.code = code;
    Object.setPrototypeOf(this, LedgerError.prototype);
  }
}

export interface Person { id: string; name: string }

export type SplitInput =
  | { type: "equal"; participants: string[] }
  | { type: "exact"; shares: Record<string, number> };

export interface ExpenseInput {
  description: string;
  amountCents: number;
  paidBy: string;
  date: string;
  split: SplitInput;
  receiptUrl?: string | null;
  note?: string | null;
}

export interface Expense {
  id: string;
  description: string;
  amountCents: number;
  paidBy: string;
  date: string;
  splitType: "equal" | "exact";
  shares: Record<string, number>;
  receiptUrl: string | null;
  note: string | null;
}

export interface SettlementInput {
  from: string;
  to: string;
  amountCents: number;
  date: string;
  note?: string | null;
}

export interface Settlement {
  id: string; from: string; to: string; amountCents: number; date: string; note: string | null;
}

export interface CounterpartyAmount { personId: string; amountCents: number }

export interface Summary {
  pay: CounterpartyAmount[];
  request: CounterpartyAmount[];
  payTotalCents: number;
  requestTotalCents: number;
  balanceCents: number;
}

export type BreakdownItem =
  | { kind: "expense"; expenseId: string; date: string; description: string;
      expenseAmountCents: number; shareCents: number; receiptUrl: string | null;
      note: string | null; paidBy: string; effectCents: number }
  | { kind: "settlement"; settlementId: string; date: string;
      amountCents: number; note: string | null; from: string; to: string;
      effectCents: number };

export interface Breakdown {
  debtorId: string;
  creditorId: string;
  totalCents: number;
  items: BreakdownItem[];
}

export type LedgerRecord =
  | { kind: "expense"; expense: Expense }
  | { kind: "settlement"; settlement: Settlement };

interface StoredExpense extends Expense { seq: number }
interface StoredSettlement extends Settlement { seq: number }

export interface LedgerData {
  version: 1;
  people: Person[];
  expenses: StoredExpense[];
  settlements: StoredSettlement[];
  nextPerson: number;
  nextExpense: number;
  nextSettlement: number;
  nextSeq: number;
}

// ---------- helpers ----------

function fail(code: LedgerErrorCode, message?: string): never {
  throw new LedgerError(code, message);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validAmount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_AMOUNT_CENTS;
}

function validDate(d: unknown): d is string {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  const day = Number(d.slice(8, 10));
  if (m < 1 || m > 12 || day < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return day <= dim;
}

function cmpDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function trimName(name: unknown): string {
  if (typeof name !== "string") fail("INVALID_NAME");
  const t = name.trim();
  if (t.length < 1 || t.length > 50) fail("INVALID_NAME");
  return t;
}

function normNote(note: unknown): string | null {
  if (note === undefined || note === null) return null;
  if (typeof note !== "string") fail("INVALID_NOTE");
  const t = note.trim();
  if (t === "") return null;
  if (t.length > 200) fail("INVALID_NOTE");
  return t;
}

function normUrl(url: unknown): string | null {
  if (url === undefined || url === null) return null;
  if (typeof url !== "string") fail("INVALID_URL");
  const t = url.trim();
  if (t === "") return null;
  if (t.length > 2048) fail("INVALID_URL");
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    fail("INVALID_URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") fail("INVALID_URL");
  return t;
}

interface NormExpense {
  description: string;
  amountCents: number;
  paidBy: string;
  date: string;
  splitType: "equal" | "exact";
  shares: Record<string, number>;
  receiptUrl: string | null;
}

function normExpense(input: unknown, people: Map<string, Person>): NormExpense {
  const inp: Record<string, unknown> = isObj(input) ? input : {};
  const d = inp.description;
  if (typeof d !== "string") fail("INVALID_DESCRIPTION");
  const description = d.trim();
  if (description.length < 1 || description.length > 200) fail("INVALID_DESCRIPTION");

  const amountCents = inp.amountCents;
  if (!validAmount(amountCents)) fail("INVALID_AMOUNT");

  const date = inp.date;
  if (!validDate(date)) fail("INVALID_DATE");

  const receiptUrl = normUrl(inp.receiptUrl);

  const paidBy = inp.paidBy;
  if (typeof paidBy !== "string" || !people.has(paidBy)) fail("UNKNOWN_PERSON");

  const split = inp.split;
  if (!isObj(split) || (split.type !== "equal" && split.type !== "exact")) fail("INVALID_SPLIT");

  const shares: Record<string, number> = {};
  if (split.type === "equal") {
    const parts = split.participants;
    if (!Array.isArray(parts) || parts.length === 0) fail("INVALID_SPLIT");
    if (new Set(parts).size !== parts.length) fail("INVALID_SPLIT");
    for (const p of parts) {
      if (typeof p !== "string" || !people.has(p)) fail("UNKNOWN_PERSON");
    }
    const n = parts.length;
    if (amountCents < n) fail("INVALID_SPLIT");
    const base = Math.floor(amountCents / n);
    const r = amountCents % n;
    const payerIn = (parts as string[]).includes(paidBy);
    (parts as string[]).forEach((p, i) => {
      let s = base;
      if (payerIn) {
        if (p === paidBy) s += r;
      } else if (i < r) {
        s += 1;
      }
      shares[p] = s;
    });
  } else {
    const sh = split.shares;
    if (!isObj(sh)) fail("INVALID_SPLIT");
    const keys = Object.keys(sh);
    if (keys.length < 1) fail("INVALID_SPLIT");
    for (const k of keys) {
      if (!people.has(k)) fail("UNKNOWN_PERSON");
    }
    let sum = 0;
    for (const k of keys) {
      const v = sh[k];
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1) fail("INVALID_SPLIT");
      sum += v;
    }
    if (sum !== amountCents) fail("INVALID_SPLIT");
    for (const k of keys) shares[k] = sh[k] as number;
  }
  const keys = Object.keys(shares);
  if (keys.length === 1 && keys[0] === paidBy) fail("INVALID_SPLIT");

  return { description, amountCents, paidBy, date, splitType: split.type, shares, receiptUrl };
}

function copyExpense(e: Expense): Expense {
  return {
    id: e.id,
    description: e.description,
    amountCents: e.amountCents,
    paidBy: e.paidBy,
    date: e.date,
    splitType: e.splitType,
    shares: { ...e.shares },
    receiptUrl: e.receiptUrl,
    note: e.note,
  };
}

function copySettlement(s: Settlement): Settlement {
  return {
    id: s.id, from: s.from, to: s.to, amountCents: s.amountCents, date: s.date, note: s.note,
  };
}

// ---------- Ledger ----------

export class Ledger {
  private people: Person[] = [];
  private peopleById = new Map<string, Person>();
  private expenses: StoredExpense[] = [];
  private settlements: StoredSettlement[] = [];
  private nextPerson = 1;
  private nextExpense = 1;
  private nextSettlement = 1;
  private nextSeq = 1;

  // People

  addPerson(name: string): Person {
    const t = trimName(name);
    const lower = t.toLowerCase();
    if (this.people.some((p) => p.name.toLowerCase() === lower)) fail("DUPLICATE_NAME");
    const person: Person = { id: "p" + this.nextPerson, name: t };
    this.nextPerson++;
    this.people.push(person);
    this.peopleById.set(person.id, person);
    return { ...person };
  }

  listPeople(): Person[] {
    return this.people.map((p) => ({ ...p }));
  }

  getPerson(id: string): Person {
    const p = typeof id === "string" ? this.peopleById.get(id) : undefined;
    if (!p) fail("UNKNOWN_PERSON");
    return { ...p };
  }

  findPersonByName(name: string): Person | null {
    if (typeof name !== "string") return null;
    const lower = name.trim().toLowerCase();
    const p = this.people.find((x) => x.name.toLowerCase() === lower);
    return p ? { ...p } : null;
  }

  // Expenses

  addExpense(input: ExpenseInput): Expense {
    const n = normExpense(input, this.peopleById);
    const note = normNote(isObj(input) ? input.note : undefined);
    const stored: StoredExpense = { id: "e" + this.nextExpense, ...n, note, seq: this.nextSeq };
    this.nextExpense++;
    this.nextSeq++;
    this.expenses.push(stored);
    return copyExpense(stored);
  }

  updateExpense(id: string, input: ExpenseInput): Expense {
    const idx = this.expenses.findIndex((e) => e.id === id);
    if (idx < 0) fail("UNKNOWN_EXPENSE");
    const n = normExpense(input, this.peopleById);
    const old = this.expenses[idx];
    const stored: StoredExpense = { id: old.id, ...n, note: null, seq: old.seq };
    stored.note = normNote(isObj(input) ? input.note : undefined);
    this.expenses[idx] = stored;
    return copyExpense(stored);
  }

  deleteExpense(id: string): void {
    const idx = this.expenses.findIndex((e) => e.id === id);
    if (idx < 0) fail("UNKNOWN_EXPENSE");
    this.expenses = this.expenses.filter((_, i) => i !== idx);
  }

  getExpense(id: string): Expense {
    const e = this.expenses.find((x) => x.id === id);
    if (!e) fail("UNKNOWN_EXPENSE");
    return copyExpense(e);
  }

  listExpenses(): Expense[] {
    return this.expenses
      .slice()
      .sort((a, b) => cmpDate(a.date, b.date) || a.seq - b.seq)
      .map(copyExpense);
  }

  // Debts

  amountOwed(debtorId: string, creditorId: string): number {
    this.checkPair(debtorId, creditorId);
    return this.owed(debtorId, creditorId);
  }

  private checkPair(a: string, b: string): void {
    if (typeof a !== "string" || !this.peopleById.has(a)) fail("UNKNOWN_PERSON");
    if (typeof b !== "string" || !this.peopleById.has(b)) fail("UNKNOWN_PERSON");
    if (a === b) fail("SAME_PERSON");
  }

  private shareOf(a: string, b: string): number {
    let total = 0;
    for (const e of this.expenses) {
      if (e.paidBy === b && Object.prototype.hasOwnProperty.call(e.shares, a)) total += e.shares[a];
    }
    return total;
  }

  private paid(a: string, b: string): number {
    let total = 0;
    for (const s of this.settlements) {
      if (s.from === a && s.to === b) total += s.amountCents;
    }
    return total;
  }

  private net(a: string, b: string): number {
    return this.shareOf(a, b) - this.shareOf(b, a) - this.paid(a, b) + this.paid(b, a);
  }

  private owed(debtor: string, creditor: string): number {
    return Math.max(0, this.net(debtor, creditor));
  }

  // Settlements

  addSettlement(input: SettlementInput): Settlement {
    const inp: Record<string, unknown> = isObj(input) ? input : {};
    const from = inp.from;
    const to = inp.to;
    if (typeof from !== "string" || !this.peopleById.has(from)) fail("UNKNOWN_PERSON");
    if (typeof to !== "string" || !this.peopleById.has(to)) fail("UNKNOWN_PERSON");
    if (from === to) fail("SAME_PERSON");
    const amountCents = inp.amountCents;
    if (!validAmount(amountCents)) fail("INVALID_AMOUNT");
    const date = inp.date;
    if (!validDate(date)) fail("INVALID_DATE");
    const note = normNote(inp.note);
    if (amountCents > this.owed(from, to)) fail("OVERPAYMENT");
    const s: StoredSettlement = {
      id: "s" + this.nextSettlement, from, to, amountCents, date, note, seq: this.nextSeq,
    };
    this.nextSettlement++;
    this.nextSeq++;
    this.settlements.push(s);
    return copySettlement(s);
  }

  deleteSettlement(id: string): void {
    const idx = this.settlements.findIndex((s) => s.id === id);
    if (idx < 0) fail("UNKNOWN_SETTLEMENT");
    this.settlements.splice(idx, 1);
  }

  listRecords(): LedgerRecord[] {
    const all: { seq: number; rec: LedgerRecord }[] = [];
    for (const e of this.expenses) all.push({ seq: e.seq, rec: { kind: "expense", expense: copyExpense(e) } });
    for (const x of this.settlements) {
      all.push({ seq: x.seq, rec: { kind: "settlement", settlement: copySettlement(x) } });
    }
    return all.sort((a, b) => a.seq - b.seq).map((r) => r.rec);
  }

  listSettlements(): Settlement[] {
    return this.settlements
      .slice()
      .sort((a, b) => cmpDate(a.date, b.date) || a.seq - b.seq)
      .map(copySettlement);
  }

  // Queries

  getSummary(personId: string): Summary {
    if (typeof personId !== "string" || !this.peopleById.has(personId)) fail("UNKNOWN_PERSON");
    const pay: CounterpartyAmount[] = [];
    const request: CounterpartyAmount[] = [];
    for (const q of this.people) {
      if (q.id === personId) continue;
      const o1 = this.owed(personId, q.id);
      if (o1 > 0) pay.push({ personId: q.id, amountCents: o1 });
      const o2 = this.owed(q.id, personId);
      if (o2 > 0) request.push({ personId: q.id, amountCents: o2 });
    }
    // stable sort keeps person creation order on ties
    pay.sort((a, b) => b.amountCents - a.amountCents);
    request.sort((a, b) => b.amountCents - a.amountCents);
    const payTotalCents = pay.reduce((s, x) => s + x.amountCents, 0);
    const requestTotalCents = request.reduce((s, x) => s + x.amountCents, 0);
    return {
      pay, request, payTotalCents, requestTotalCents,
      balanceCents: requestTotalCents - payTotalCents,
    };
  }

  getBreakdown(debtorId: string, creditorId: string): Breakdown {
    this.checkPair(debtorId, creditorId);
    const entries: { seq: number; date: string; item: BreakdownItem }[] = [];
    const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
    for (const e of this.expenses) {
      let share: number | null = null;
      let effect = 0;
      if (e.paidBy === creditorId && has(e.shares, debtorId)) {
        share = e.shares[debtorId];
        effect = share;
      } else if (e.paidBy === debtorId && has(e.shares, creditorId)) {
        share = e.shares[creditorId];
        effect = -share;
      }
      if (share === null) continue;
      entries.push({
        seq: e.seq, date: e.date,
        item: {
          kind: "expense", expenseId: e.id, date: e.date, description: e.description,
          expenseAmountCents: e.amountCents, shareCents: share,
          receiptUrl: e.receiptUrl, note: e.note,
          paidBy: e.paidBy, effectCents: effect,
        },
      });
    }
    for (const s of this.settlements) {
      const fwd = s.from === debtorId && s.to === creditorId;
      const back = s.from === creditorId && s.to === debtorId;
      if (!fwd && !back) continue;
      entries.push({
        seq: s.seq, date: s.date,
        item: {
          kind: "settlement", settlementId: s.id, date: s.date,
          amountCents: s.amountCents, note: s.note, from: s.from, to: s.to,
          effectCents: fwd ? -s.amountCents : s.amountCents,
        },
      });
    }
    entries.sort((a, b) => cmpDate(a.date, b.date) || a.seq - b.seq);
    return {
      debtorId, creditorId,
      totalCents: this.net(debtorId, creditorId),
      items: entries.map((x) => x.item),
    };
  }

  // Persistence

  toJSON(): LedgerData {
    return {
      version: 1,
      people: this.people.map((p) => ({ ...p })),
      expenses: this.expenses.map((e) => ({ ...copyExpense(e), seq: e.seq })),
      settlements: this.settlements.map((s) => ({ ...copySettlement(s), seq: s.seq })),
      nextPerson: this.nextPerson,
      nextExpense: this.nextExpense,
      nextSettlement: this.nextSettlement,
      nextSeq: this.nextSeq,
    };
  }

  static fromJSON(data: unknown): Ledger {
    try {
      return Ledger.restore(data);
    } catch (err) {
      if (err instanceof LedgerError && err.code === "INVALID_DATA") throw err;
      throw new LedgerError("INVALID_DATA");
    }
  }

  private static restore(data: unknown): Ledger {
    const bad = (): never => fail("INVALID_DATA");
    if (!isObj(data) || data.version !== 1) bad();
    const d = data as Record<string, unknown>;
    const posInt = (v: unknown): number => {
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) bad();
      return v as number;
    };
    if (!Array.isArray(d.people) || !Array.isArray(d.expenses) || !Array.isArray(d.settlements)) bad();
    const nextPerson = posInt(d.nextPerson);
    const nextExpense = posInt(d.nextExpense);
    const nextSettlement = posInt(d.nextSettlement);
    const nextSeq = posInt(d.nextSeq);

    const idNum = (id: unknown, prefix: string): number => {
      if (typeof id !== "string") return bad();
      const m = new RegExp("^" + prefix + "([1-9]\\d*)$").exec(id);
      if (!m) return bad();
      const n = Number(m[1]);
      if (!Number.isSafeInteger(n)) bad();
      return n;
    };

    const L = new Ledger();
    const names = new Set<string>();
    let last = 0;
    for (const raw of d.people as unknown[]) {
      if (!isObj(raw)) bad();
      const r = raw as Record<string, unknown>;
      const n = idNum(r.id, "p");
      if (n <= last || n >= nextPerson) bad();
      last = n;
      if (typeof r.name !== "string") bad();
      const t = trimName(r.name);
      if (t !== r.name) bad();
      const lower = t.toLowerCase();
      if (names.has(lower)) bad();
      names.add(lower);
      const person: Person = { id: r.id as string, name: t };
      L.people.push(person);
      L.peopleById.set(person.id, person);
    }

    const seqs = new Set<number>();
    const seqOf = (v: unknown): number => {
      const s = posInt(v);
      if (s >= nextSeq || seqs.has(s)) bad();
      seqs.add(s);
      return s;
    };

    last = 0;
    let lastSeq = 0;
    for (const raw of d.expenses as unknown[]) {
      if (!isObj(raw)) bad();
      const r = raw as Record<string, unknown>;
      const n = idNum(r.id, "e");
      if (n <= last || n >= nextExpense) bad();
      last = n;
      const seq = seqOf(r.seq);
      if (seq <= lastSeq) bad();
      lastSeq = seq;
      if (!isObj(r.shares) || (r.splitType !== "equal" && r.splitType !== "exact")) bad();
      const sh = r.shares as Record<string, unknown>;
      const split: SplitInput = r.splitType === "equal"
        ? { type: "equal", participants: Object.keys(sh) }
        : { type: "exact", shares: sh as Record<string, number> };
      const note = normNote(r.note);
      const norm = normExpense(
        {
          description: r.description, amountCents: r.amountCents, paidBy: r.paidBy,
          date: r.date, split, receiptUrl: r.receiptUrl,
        },
        L.peopleById,
      );
      if (
        norm.description !== r.description || norm.date !== r.date ||
        norm.receiptUrl !== r.receiptUrl || norm.splitType !== r.splitType ||
        note !== (r.note === undefined ? null : r.note)
      ) bad();
      for (const k of Object.keys(norm.shares)) if (norm.shares[k] !== sh[k]) bad();
      L.expenses.push({ id: r.id as string, ...norm, note, seq });
    }

    last = 0;
    lastSeq = 0;
    for (const raw of d.settlements as unknown[]) {
      if (!isObj(raw)) bad();
      const r = raw as Record<string, unknown>;
      const n = idNum(r.id, "s");
      if (n <= last || n >= nextSettlement) bad();
      last = n;
      const seq = seqOf(r.seq);
      if (seq <= lastSeq) bad();
      lastSeq = seq;
      if (typeof r.from !== "string" || !L.peopleById.has(r.from)) bad();
      if (typeof r.to !== "string" || !L.peopleById.has(r.to)) bad();
      if (r.from === r.to) bad();
      if (!validAmount(r.amountCents)) bad();
      if (!validDate(r.date)) bad();
      const note = normNote(r.note);
      if (note !== r.note) bad();
      L.settlements.push({
        id: r.id as string, from: r.from as string, to: r.to as string,
        amountCents: r.amountCents as number, date: r.date as string, note, seq,
      });
    }


    L.nextPerson = nextPerson;
    L.nextExpense = nextExpense;
    L.nextSettlement = nextSettlement;
    L.nextSeq = nextSeq;
    return L;
  }
}
