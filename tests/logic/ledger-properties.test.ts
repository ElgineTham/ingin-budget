// Random-sequence property tests (AC-1 .. AC-12) against the independent reference model.
// Updated to the pairwise-netting rule (specs/pairwise-netting.md): the netting invariants
// are tagged NET-AC-24 (spec AC-24).
import { describe, it, expect, beforeAll } from "vitest";
import { Ledger, LedgerError } from "../../src/ledger";
import { Rng } from "./rng";
import { RefModel, equalShares } from "./reference-model";
import type { RefExpenseInput } from "./reference-model";

const DATES = ["2024-03-01", "2024-03-02", "2024-03-03", "2024-03-04", "2024-03-05", "2024-03-06"];
const SEEDS = 300;

// ---------------------------------------------------------------- helpers

function canon(v: any): string {
  if (v === undefined) return "undefined";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  const keys = Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
}

class Violation extends Error {
  constructor(public ac: string, msg: string) {
    super(msg);
  }
}

function same(ac: string, actual: unknown, expected: unknown, what: string): void {
  if (canon(actual) !== canon(expected)) {
    throw new Violation(ac, `${what}: expected ${canon(expected)} but got ${canon(actual)}`);
  }
}
function need(ac: string, cond: boolean, what: string): void {
  if (!cond) throw new Violation(ac, what);
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x === undefined ? null : x));
const roundTrip = (L: Ledger): Ledger => Ledger.fromJSON(JSON.parse(JSON.stringify(L.toJSON())));

/** Differences allowed only in numeric leaves (id counters). Returns an error string or null. */
function numericOnlyDiff(a: any, b: any, path = "$", diffs: string[] = []): string | null {
  if (typeof a === "number" && typeof b === "number") {
    if (a !== b) diffs.push(path);
    return diffs.length > 6 ? "too many numeric differences: " + diffs.join(",") : null;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: array length ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const r = numericOnlyDiff(a[i], b[i], `${path}[${i}]`, diffs);
      if (r) return r;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (canon(ka) !== canon(kb)) return `${path}: keys differ`;
    for (const k of ka) {
      const r = numericOnlyDiff(a[k], b[k], `${path}.${k}`, diffs);
      if (r) return r;
    }
    return null;
  }
  return canon(a) === canon(b) ? null : `${path}: ${canon(a)} vs ${canon(b)}`;
}

// ---------------------------------------------------------------- generators

interface Counters {
  receipt: number;
  desc: number;
}

function genReceipt(rng: Rng, c: Counters): string | null | undefined {
  const n = ++c.receipt;
  const r = rng.int(0, 5);
  if (r === 0) return undefined;
  if (r === 1) return null;
  if (r === 2) return rng.chance(0.5) ? "" : "   ";
  if (r === 3 || r === 4) return `  https://example.com/${n}  `;
  return `http://localhost:3000/${n}`;
}

function genAmountFor(rng: Rng, n: number): number {
  const k = rng.int(1, 2000);
  switch (rng.int(0, 5)) {
    case 0:
      return n * k + 1;
    case 1:
      return n * k + n - 1;
    case 2:
      return n;
    case 3:
      return n * k;
    case 4:
      return n * rng.int(1, 5) + rng.int(0, n);
    default:
      return Math.max(n, rng.int(n, 100000));
  }
}

function genParticipants(rng: Rng, ids: string[], payer: string): string[] {
  let parts = rng.shuffle(ids).slice(0, rng.int(1, ids.length));
  if (rng.chance(0.45) && !parts.includes(payer)) parts.splice(rng.int(0, parts.length), 0, payer);
  if (rng.chance(0.3) && parts.includes(payer) && parts.length > 1) parts = parts.filter((p) => p !== payer);
  if (parts.length === 1 && parts[0] === payer) {
    const other = rng.pick(ids.filter((x) => x !== payer));
    parts = rng.shuffle([payer, other]);
  }
  return parts;
}

function genExpenseInput(rng: Rng, ids: string[], c: Counters): RefExpenseInput {
  const payer = rng.pick(ids);
  const n = ++c.desc;
  const description = rng.chance(0.2) ? `  Exp ${n}  ` : `Exp ${n}`;
  const date = rng.pick(DATES);
  const receiptUrl = genReceipt(rng, c);
  if (rng.chance(0.65)) {
    const participants = genParticipants(rng, ids, payer);
    const amountCents = genAmountFor(rng, participants.length);
    return { description, amountCents, paidBy: payer, date, split: { type: "equal", participants }, receiptUrl };
  }
  const participants = genParticipants(rng, ids, payer);
  const shares: Record<string, number> = {};
  let sum = 0;
  for (const p of participants) {
    shares[p] = rng.int(1, 5000);
    sum += shares[p];
  }
  return { description, amountCents: sum, paidBy: payer, date, split: { type: "exact", shares }, receiptUrl };
}

interface Op {
  t: "addPerson" | "addExpense" | "updateExpense" | "deleteExpense" | "addSettlement" | "deleteSettlement";
  name?: string;
  id?: string;
  input?: any;
  /** Deliberately invalid operation: the ledger must throw exactly this code. */
  expectCode?: string;
}

function genInvalid(rng: Rng, M: RefModel, c: Counters): Op {
  const ids = M.ids();
  const good = genExpenseInput(rng, ids, c);
  const k = rng.int(0, 17);
  switch (k) {
    case 0:
      return { t: "addExpense", input: { ...good, amountCents: 0 }, expectCode: "INVALID_AMOUNT" };
    case 1:
      return { t: "addExpense", input: { ...good, amountCents: -1 }, expectCode: "INVALID_AMOUNT" };
    case 2:
      return { t: "addExpense", input: { ...good, amountCents: 10.5 }, expectCode: "INVALID_AMOUNT" };
    case 3:
      return { t: "addExpense", input: { ...good, amountCents: 100_000_001 }, expectCode: "INVALID_AMOUNT" };
    case 4:
      return { t: "addExpense", input: { ...good, paidBy: "p99" }, expectCode: "UNKNOWN_PERSON" };
    case 5:
      return { t: "addExpense", input: { ...good, date: "2024-02-30" }, expectCode: "INVALID_DATE" };
    case 6:
      return { t: "addExpense", input: { ...good, receiptUrl: "javascript:alert(1)" }, expectCode: "INVALID_URL" };
    case 7:
      return { t: "addExpense", input: { ...good, receiptUrl: "not a url" }, expectCode: "INVALID_URL" };
    case 8: {
      // exact split off by one cent (too many or too few)
      const p = rng.pick(ids.filter((x) => x !== good.paidBy));
      const amt = rng.int(2, 5000);
      const delta = rng.chance(0.5) ? 1 : -1;
      return {
        t: "addExpense",
        input: { ...good, amountCents: amt, split: { type: "exact", shares: { [p]: amt + delta } } },
        expectCode: "INVALID_SPLIT",
      };
    }
    case 9: {
      const p = rng.pick(ids);
      return {
        t: "addExpense",
        input: { ...good, amountCents: 1000, split: { type: "equal", participants: [p, p] } },
        expectCode: "INVALID_SPLIT",
      };
    }
    case 10:
      return { t: "updateExpense", id: "e99", input: good, expectCode: "UNKNOWN_EXPENSE" };
    case 11:
      return { t: "deleteExpense", id: "e99", expectCode: "UNKNOWN_EXPENSE" };
    case 12:
      return { t: "deleteSettlement", id: "s99", expectCode: "UNKNOWN_SETTLEMENT" };
    case 13: {
      const p = rng.pick(ids);
      return {
        t: "addSettlement",
        input: { from: p, to: p, amountCents: 1, date: "2024-03-01" },
        expectCode: "SAME_PERSON",
      };
    }
    case 14: {
      const [a, b] = rng.shuffle(ids);
      return {
        t: "addSettlement",
        input: { from: a, to: b, amountCents: M.owed(a, b) + 1, date: rng.pick(DATES) },
        expectCode: "OVERPAYMENT",
      };
    }
    case 15:
      return { t: "addPerson", name: "   ", expectCode: "INVALID_NAME" };
    case 16:
      return { t: "addPerson", name: M.people[0].name.toUpperCase(), expectCode: "DUPLICATE_NAME" };
    default: {
      if (M.expenses.length === 0) return { t: "deleteExpense", id: "e99", expectCode: "UNKNOWN_EXPENSE" };
      const e = rng.pick(M.expenses);
      return { t: "updateExpense", id: e.id, input: { ...good, amountCents: 0 }, expectCode: "INVALID_AMOUNT" };
    }
  }
}

function genOp(rng: Rng, M: RefModel, c: Counters, nextName: () => string): Op {
  const ids = M.ids();
  const r = rng.int(1, 100);
  if (r <= 15) return genInvalid(rng, M, c);
  if (r <= 19 && ids.length < 6) return { t: "addPerson", name: nextName() };
  if (r <= 50 || (M.expenses.length === 0 && r <= 80)) return { t: "addExpense", input: genExpenseInput(rng, ids, c) };
  if (r <= 62 && M.expenses.length > 0) {
    return { t: "updateExpense", id: rng.pick(M.expenses).id, input: genExpenseInput(rng, ids, c) };
  }
  if (r <= 70 && M.expenses.length > 0) return { t: "deleteExpense", id: rng.pick(M.expenses).id };
  if (r <= 94) {
    const pairs: [string, string][] = [];
    for (const d of ids) for (const cr of ids) if (d !== cr && M.owed(d, cr) > 0) pairs.push([d, cr]);
    if (pairs.length > 0) {
      const [d, cr] = rng.pick(pairs);
      const owed = M.owed(d, cr);
      const amt = rng.chance(0.4) ? owed : rng.int(1, owed);
      return {
        t: "addSettlement",
        input: { from: d, to: cr, amountCents: amt, date: rng.pick(DATES), note: rng.chance(0.5) ? null : "  note " + rng.int(1, 99) + " " },
      };
    }
    return { t: "addExpense", input: genExpenseInput(rng, ids, c) };
  }
  if (M.settlements.length > 0) return { t: "deleteSettlement", id: rng.pick(M.settlements).id };
  return { t: "addExpense", input: genExpenseInput(rng, ids, c) };
}

function applyLedger(L: Ledger, op: Op): any {
  switch (op.t) {
    case "addPerson":
      return L.addPerson(op.name as any);
    case "addExpense":
      return L.addExpense(clone(op.input));
    case "updateExpense":
      return L.updateExpense(op.id!, clone(op.input));
    case "deleteExpense":
      return L.deleteExpense(op.id!);
    case "addSettlement":
      return L.addSettlement(clone(op.input));
    case "deleteSettlement":
      return L.deleteSettlement(op.id!);
  }
}

// ---------------------------------------------------------------- invariants

function expectedExpense(e: RefModel["expenses"][number]) {
  return {
    id: e.id,
    description: e.description,
    amountCents: e.amount,
    paidBy: e.paidBy,
    date: e.date,
    splitType: e.splitType,
    shares: e.shares,
    receiptUrl: e.receiptUrl,
    note: e.note,
  };
}

function checkEqualRule(shares: Record<string, number>, payer: string, participants: string[], amount: number, label: string) {
  const n = participants.length;
  const base = Math.floor(amount / n);
  const r = amount % n;
  same("AC-2", Object.keys(shares).sort(), participants.slice().sort(), `${label} share keys`);
  if (participants.includes(payer)) {
    for (const p of participants) {
      same("AC-2", shares[p], p === payer ? base + r : base, `${label} share of ${p} (payer ${payer} in split)`);
    }
    for (const p of participants) if (p !== payer) need("AC-2", shares[payer] - shares[p] === r, `${label} payer exceeds others by exactly r`);
  } else {
    participants.forEach((p, i) => same("AC-2", shares[p], base + (i < r ? 1 : 0), `${label} share of ${p} (payer outside, index ${i})`));
    const v = Object.values(shares);
    need("AC-2", Math.max(...v) - Math.min(...v) <= 1, `${label} max-min <= 1`);
  }
  same("AC-2", shares, equalShares(amount, payer, participants), `${label} vs oracle`);
}

function checkInvariants(L: Ledger, M: RefModel): void {
  const ids = M.ids();
  same("AC-7", L.listPeople().map((p) => p.id), ids, "people ids");

  // expenses: AC-1 / AC-2
  const exps = L.listExpenses();
  const modelOrder = M.expenses
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq))
    .map((e) => e.id);
  same("AC-7", exps.map((e) => e.id), modelOrder, "listExpenses order (date asc, creation tie)");
  for (const e of exps) {
    const me = M.expenses.find((x) => x.id === e.id)!;
    let sum = 0;
    for (const v of Object.values(e.shares)) {
      need("AC-1", Number.isInteger(v) && v >= 1, `expense ${e.id} has share ${v} (must be integer >= 1)`);
      sum += v;
    }
    need("AC-1", sum === e.amountCents, `expense ${e.id} shares sum ${sum} != amount ${e.amountCents}`);
    if (me.splitType === "equal") checkEqualRule(e.shares, me.paidBy, me.participants, me.amount, `expense ${e.id}`);
    else same("AC-1", e.shares, me.shares, `exact expense ${e.id} shares`);
    same("AC-8", expectedExpense(me), e, `expense ${e.id} fields`);
    const r = L.getExpense(e.id).receiptUrl;
    need("AC-8", r === null || r === r.trim(), `stored receipt of ${e.id} has surrounding whitespace`);
  }
  same(
    "AC-7",
    L.listSettlements().map((s) => s.id),
    M.settlements
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq))
      .map((s) => s.id),
    "listSettlements order",
  );

  // debt matrix AC-3 (netted rule) and NET-AC-24 antisymmetry
  for (const d of ids)
    for (const c of ids) {
      if (d === c) continue;
      const a = L.amountOwed(d, c);
      same("AC-3", a, M.owed(d, c), `amountOwed(${d},${c})`);
      need("AC-3", a >= 0, `amountOwed(${d},${c}) negative`);
      const back = L.amountOwed(c, d);
      need("NET-AC-24", a === 0 || back === 0, `both directions non-zero for ${d}/${c}: ${a} and ${back}`);
      same("NET-AC-24", a - back, M.net(d, c), `amountOwed(${d},${c}) - amountOwed(${c},${d}) vs net`);
      same("NET-AC-24", M.net(d, c), -M.net(c, d), `net(${d},${c}) == -net(${c},${d})`);
    }

  // summaries AC-4,5,6
  const sums = new Map(ids.map((id) => [id, L.getSummary(id)]));
  let total = 0;
  for (const id of ids) {
    const s = sums.get(id)!;
    total += s.balanceCents;
    same("AC-6", s, M.summary(id), `summary(${id})`);
    same("NET-AC-24", s.balanceCents, M.balanceDirect(id), `balance(${id}) equals old-rule / direct balance`);
    for (const x of s.pay) need("NET-AC-24", !s.request.some((y) => y.personId === x.personId), `${id}: ${x.personId} in both pay and request`);
    need("AC-6", s.balanceCents === s.requestTotalCents - s.payTotalCents, `balance identity ${id}`);
  }
  need("AC-4", total === 0, `balances sum to ${total}, not 0`);
  for (const a of ids)
    for (const b of ids) {
      if (a === b) continue;
      const pay = sums.get(a)!.pay.find((x) => x.personId === b);
      const req = sums.get(b)!.request.find((x) => x.personId === a);
      need("AC-5", (pay === undefined) === (req === undefined), `pair ${a}/${b}: pay entry and request entry presence differ`);
      if (pay && req) need("AC-5", pay.amountCents === req.amountCents, `pair ${a}/${b}: ${pay.amountCents} vs ${req.amountCents}`);
    }

  // breakdowns AC-7, AC-8
  for (const d of ids)
    for (const c of ids) {
      if (d === c) continue;
      const bd = L.getBreakdown(d, c);
      same("AC-7", bd, M.breakdown(d, c), `breakdown(${d},${c})`);
      same("NET-AC-24", bd.totalCents, M.net(d, c), `breakdown(${d},${c}).totalCents vs net`);
      same("NET-AC-24", bd.items.reduce((acc: number, it: any) => acc + it.effectCents, 0), bd.totalCents, `breakdown(${d},${c}) effect sum vs total`);
      if (L.amountOwed(d, c) > 0) same("NET-AC-24", bd.totalCents, L.amountOwed(d, c), `breakdown(${d},${c}).totalCents vs amountOwed`);
      same("NET-AC-24", L.getBreakdown(c, d).items.map((i: any) => i.expenseId ?? i.settlementId), bd.items.map((i: any) => i.expenseId ?? i.settlementId), `breakdown(${d},${c}) and (${c},${d}) list the same items`);
      const keys = bd.items.map((i: any) => (i.kind === "expense" ? "E" + i.expenseId : "S" + i.settlementId));
      need("AC-7", new Set(keys).size === keys.length, `breakdown(${d},${c}) has a duplicate item`);
      for (const it of bd.items as any[]) {
        if (it.kind === "expense") {
          const r = L.getExpense(it.expenseId).receiptUrl;
          need("AC-8", it.receiptUrl === r, `breakdown(${d},${c}) item ${it.expenseId} receipt ${canon(it.receiptUrl)} != ${canon(r)}`);
          need("AC-8", it.receiptUrl === null || it.receiptUrl === it.receiptUrl.trim(), "receipt in breakdown not trimmed");
        } else {
          need("AC-8", !("receiptUrl" in it), `settlement item ${it.settlementId} has a receiptUrl property`);
        }
      }
    }
}

function probeIds(L: Ledger, M: RefModel): void {
  const c = roundTrip(L);
  same("AC-9", c.addPerson("Probe Person").id, "p" + M.nextPerson, "next person id");
  same(
    "AC-9",
    c.addExpense({ description: "probe", amountCents: 1, paidBy: "p1", date: "2024-03-01", split: { type: "exact", shares: { p2: 1 } } }).id,
    "e" + M.nextExpense,
    "next expense id",
  );
  // netting: pay in the direction that is actually owed (add a second probe expense if p1/p2 are exactly square)
  if (c.amountOwed("p2", "p1") < 1 && c.amountOwed("p1", "p2") < 1) {
    c.addExpense({ description: "probe 2", amountCents: 1, paidBy: "p1", date: "2024-03-01", split: { type: "exact", shares: { p2: 1 } } });
  }
  const [from, to] = c.amountOwed("p2", "p1") >= 1 ? ["p2", "p1"] : ["p1", "p2"];
  same("AC-9", c.addSettlement({ from, to, amountCents: 1, date: "2024-03-01" }).id, "s" + M.nextSettlement, "next settlement id");
}

// ---------------------------------------------------------------- one seed

const stats = { ops: 0, accepted: 0, overpaymentModel: 0, overpaymentInvalid: 0, formerOverpayment: 0, invalid: 0, remainderEqual: 0, payerIn: 0, payerOut: 0, restores: 0, undos: 0, seeds: 0 };
const failures: Record<string, string[]> = {};
const other: string[] = [];

function record(seed: number, step: number, e: unknown): void {
  if (e instanceof Violation) {
    (failures[e.ac] ??= []).push(`seed=${seed} step=${step}: ${e.message}`);
  } else {
    other.push(`seed=${seed} step=${step}: unexpected ${String((e as any)?.stack ?? e)}`);
  }
}

function runSeed(seed: number): void {
  const rng = new Rng(seed);
  const M = new RefModel();
  const L = new Ledger();
  let twin = new Ledger();
  const counters: Counters = { receipt: 0, desc: 0 };
  let personN = 0;
  const nextName = () => `Person${++personN}`;
  const nPeople = rng.int(2, 6);
  for (let i = 0; i < nPeople; i++) {
    const name = nextName();
    M.addPerson(name);
    L.addPerson(name);
    twin.addPerson(name);
  }
  const steps = rng.int(5, 40);
  let step = 0;
  try {
    checkInvariants(L, M);
    for (step = 1; step <= steps; step++) {
      const op = genOp(rng, M, counters, nextName);
      stats.ops++;
      const before = JSON.stringify(L.toJSON());
      let res: any;
      let err: any;
      try {
        res = applyLedger(L, op);
      } catch (e) {
        err = e;
      }
      let tres: any;
      let terr: any;
      try {
        tres = applyLedger(twin, op);
      } catch (e) {
        terr = e;
      }

      // model verdict
      let expectCode: string | undefined = op.expectCode;
      let modelRes: any;
      if (!op.expectCode) {
        switch (op.t) {
          case "addPerson": {
            const id = M.addPerson(op.name!);
            modelRes = { id, name: op.name!.trim() };
            break;
          }
          case "addExpense": {
            const o = M.addExpense(op.input);
            modelRes = o.ok ? expectedExpense(o.expense) : undefined;
            break;
          }
          case "updateExpense": {
            const o = M.updateExpense(op.id!, op.input);
            if (o.ok) modelRes = expectedExpense(o.expense);
            else expectCode = o.code;
            break;
          }
          case "deleteExpense": {
            const o = M.deleteExpense(op.id!);
            if (!o.ok) expectCode = o.code;
            break;
          }
          case "addSettlement": {
            const o = M.addSettlement(op.input);
            if (o.ok) {
              const s = o.settlement;
              modelRes = { id: s.id, from: s.from, to: s.to, amountCents: s.amount, date: s.date, note: s.note };
            } else expectCode = o.code;
            break;
          }
          case "deleteSettlement":
            M.deleteSettlement(op.id!);
            break;
        }
        if (expectCode) stats.overpaymentModel++;
      }
      if (op.expectCode) stats.invalid++;
      if (op.expectCode === "OVERPAYMENT") stats.overpaymentInvalid++;
      // edits/deletes the old rule would have rejected, now accepted (netting)
      if (!op.expectCode && (op.t === "updateExpense" || op.t === "deleteExpense") && M.oldRuleViolated()) stats.formerOverpayment++;

      if (expectCode) {
        need("AC-9", err instanceof LedgerError, `${op.t} expected to throw ${expectCode} but ${err ? "threw " + String(err) : "succeeded"}`);
        same("AC-9", err.code, expectCode, `${op.t} error code`);
        same("AC-9", JSON.stringify(L.toJSON()), before, `ledger changed after rejected ${op.t}`);
        probeIds(L, M);
      } else {
        need("AC-9", !err, `${op.t} should have been accepted (model says valid) but threw ${String(err)} ${(err as any)?.code ?? ""}`);
        stats.accepted++;
        if (op.t === "addPerson" || op.t === "addExpense" || op.t === "updateExpense" || op.t === "addSettlement") {
          same("AC-1", res, modelRes, `${op.t} result`);
        }
        if ((op.t === "addExpense" || op.t === "updateExpense") && op.input.split.type === "equal") {
          const n = op.input.split.participants.length;
          if (op.input.amountCents % n !== 0) stats.remainderEqual++;
          if (op.input.split.participants.includes(op.input.paidBy)) stats.payerIn++;
          else stats.payerOut++;
        }
      }

      // twin result must match the main ledger exactly (AC-10)
      same("AC-10", terr ? (terr as any).code : "ok", err ? (err as any).code : "ok", `twin outcome of ${op.t}`);
      same("AC-10", tres, res, `twin result of ${op.t}`);
      same("AC-10", twin.toJSON(), L.toJSON(), "twin state");

      checkInvariants(L, M);

      if (rng.chance(0.2)) {
        twin = roundTrip(twin);
        stats.restores++;
      }
      if (rng.chance(0.3)) undoExperiment(rng, L, M, counters);
    }
    step = steps + 1;

    // AC-11: order independence over the final expense set (settlements ignored)
    const inputs = M.expenses.map((e) => ({
      description: e.description,
      amountCents: e.amount,
      paidBy: e.paidBy,
      date: e.date,
      split: e.splitType === "equal" ? { type: "equal" as const, participants: e.participants.slice() } : { type: "exact" as const, shares: { ...e.shares } },
      receiptUrl: e.receiptUrl,
    }));
    for (let k = 0; k < 3; k++) {
      const order = k === 0 ? inputs.slice().reverse() : rng.shuffle(inputs);
      const L2 = new Ledger();
      for (const p of M.people) L2.addPerson(p.name);
      for (const inp of order) L2.addExpense(clone(inp));
      for (const d of M.ids())
        for (const c of M.ids())
          if (d !== c) same("AC-11", L2.amountOwed(d, c), M.owedExpensesOnly(d, c), `order ${k}: amountOwed(${d},${c})`);
    }
  } catch (e) {
    record(seed, step, e);
  }
}

function undoExperiment(rng: Rng, L: Ledger, M: RefModel, c: Counters): void {
  stats.undos++;
  const C = roundTrip(L);
  const ids = M.ids();
  const snapJson = C.toJSON();
  const snapMatrix = ids.flatMap((d) => ids.filter((x) => x !== d).map((x) => C.amountOwed(d, x)));
  const snapSums = ids.map((i) => C.getSummary(i));
  const snapLists = [C.listPeople(), C.listExpenses(), C.listSettlements()];
  const snapJsonStr = JSON.stringify(snapJson);
  let kind = "expense";
  if (rng.chance(0.5)) {
    const input = genExpenseInput(rng, ids, c);
    const e = C.addExpense(clone(input));
    C.deleteExpense(e.id);
  } else {
    const pairs: [string, string][] = [];
    for (const d of ids) for (const cr of ids) if (d !== cr && M.owed(d, cr) > 0) pairs.push([d, cr]);
    if (pairs.length === 0) return;
    kind = "settlement";
    const [d, cr] = rng.pick(pairs);
    const s = C.addSettlement({ from: d, to: cr, amountCents: rng.int(1, M.owed(d, cr)), date: rng.pick(DATES) });
    C.deleteSettlement(s.id);
  }
  same("AC-12", [C.listPeople(), C.listExpenses(), C.listSettlements()], snapLists, `lists after add+delete ${kind}`);
  same("AC-12", ids.flatMap((d) => ids.filter((x) => x !== d).map((x) => C.amountOwed(d, x))), snapMatrix, `matrix after add+delete ${kind}`);
  same("AC-12", ids.map((i) => C.getSummary(i)), snapSums, `summaries after add+delete ${kind}`);
  const diff = numericOnlyDiff(JSON.parse(snapJsonStr), JSON.parse(JSON.stringify(C.toJSON())));
  need("AC-12", diff === null, `toJSON differs beyond id counters after add+delete ${kind}: ${diff}`);
}

// ---------------------------------------------------------------- tests

beforeAll(() => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    stats.seeds++;
    runSeed(seed);
  }
}, 60_000);

const report = (key: string) => (failures[key] ?? []).slice(0, 5);

describe("random sequences vs reference model (seeds 1..300)", () => {
  it("harness sanity: all 300 seeds ran, no unexpected crashes in the harness", () => {
    expect(stats.seeds).toBe(SEEDS);
    expect(other.slice(0, 5)).toEqual([]);
  });

  it("harness sanity: sequences exercise remainders, payer in/out, overpayments, former-overpayment edits, restores and undo", () => {
    expect(stats.ops).toBeGreaterThan(3000);
    expect(stats.remainderEqual).toBeGreaterThan(200);
    expect(stats.payerIn).toBeGreaterThan(200);
    expect(stats.payerOut).toBeGreaterThan(100);
    expect(stats.overpaymentModel).toBe(0); // update/delete never produce OVERPAYMENT any more
    expect(stats.overpaymentInvalid).toBeGreaterThan(20); // addSettlement beyond the netted amount
    expect(stats.formerOverpayment).toBeGreaterThan(20); // old-rule OVERPAYMENT edits now accepted
    expect(stats.invalid).toBeGreaterThan(300);
    expect(stats.restores).toBeGreaterThan(100);
    expect(stats.undos).toBeGreaterThan(100);
  });

  it("AC-1 share conservation: shares sum to amount, every share an integer >= 1 (and op results match the oracle)", () => {
    expect(report("AC-1")).toEqual([]);
  });
  it("AC-2 equal-split rule matches the oracle exactly", () => {
    expect(report("AC-2")).toEqual([]);
  });
  it("AC-3 amountOwed matrix equals the netted oracle and is never negative", () => {
    expect(report("AC-3")).toEqual([]);
  });
  it("AC-24 netting invariants: antisymmetry, one direction only, balances equal old-rule balances, breakdown effects sum to total", () => {
    expect(report("NET-AC-24")).toEqual([]);
  });
  it("AC-4 money is conserved: balances sum to 0", () => {
    expect(report("AC-4")).toEqual([]);
  });
  it("AC-5 pair symmetry between pay and request entries", () => {
    expect(report("AC-5")).toEqual([]);
  });
  it("AC-6 summaries (order, totals, balance) equal the oracle", () => {
    expect(report("AC-6")).toEqual([]);
  });
  it("AC-7 breakdowns (items, order, total, no duplicates) equal the oracle; list orders match", () => {
    expect(report("AC-7")).toEqual([]);
  });
  it("AC-8 receipts reach breakdown rows unchanged, trimmed, null when blank; settlements have no receiptUrl", () => {
    expect(report("AC-8")).toEqual([]);
  });
  it("AC-9 rejected and invalid operations change nothing and consume no ids; model-predicted overpayments throw OVERPAYMENT", () => {
    expect(report("AC-9")).toEqual([]);
  });
  it("AC-10 persistence mid-sequence: restored twin ledger behaves identically", () => {
    expect(report("AC-10")).toEqual([]);
  });
  it("AC-11 order independence of the debt matrix for expense-only sets", () => {
    expect(report("AC-11")).toEqual([]);
  });
  it("AC-12 undo: add then delete returns identical data, matrix and summaries", () => {
    expect(report("AC-12")).toEqual([]);
  });
});
