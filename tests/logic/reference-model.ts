/**
 * Independent oracle for the money rules in specs/app-logic-verification.md,
 * updated to the pairwise-netting rule of specs/pairwise-netting.md.
 * Deliberately imports nothing from the application code.
 *
 * Definitions (spec, for distinct people a, b):
 *   shareOf(a, b) = sum of shares[a] over expenses paid by b
 *   paid(a, b)    = sum of settlement amounts from a to b
 *   net(a, b)     = shareOf(a,b) - shareOf(b,a) - paid(a,b) + paid(b,a)
 *   owed(a, b)    = max(0, net(a, b))
 */

export type RefSplit =
  | { type: "equal"; participants: string[] }
  | { type: "exact"; shares: Record<string, number> };

export interface RefExpenseInput {
  description: string;
  amountCents: number;
  paidBy: string;
  date: string;
  split: RefSplit;
  receiptUrl?: string | null;
  note?: string | null;
}

export interface RefExpense {
  id: string;
  seq: number;
  description: string;
  amount: number;
  paidBy: string;
  date: string;
  splitType: "equal" | "exact";
  participants: string[]; // array order for equal splits; key order for exact
  shares: Record<string, number>;
  receiptUrl: string | null;
  note: string | null;
}

export interface RefSettlement {
  id: string;
  seq: number;
  from: string;
  to: string;
  amount: number;
  date: string;
  note: string | null;
}

export interface RefSummary {
  pay: { personId: string; amountCents: number }[];
  request: { personId: string; amountCents: number }[];
  payTotalCents: number;
  requestTotalCents: number;
  balanceCents: number;
}

export type RefItem =
  | {
      kind: "expense";
      expenseId: string;
      date: string;
      description: string;
      expenseAmountCents: number;
      shareCents: number;
      receiptUrl: string | null;
      note: string | null;
      paidBy: string;
      effectCents: number;
    }
  | {
      kind: "settlement";
      settlementId: string;
      date: string;
      amountCents: number;
      note: string | null;
      from: string;
      to: string;
      effectCents: number;
    };

export interface RefBreakdown {
  debtorId: string;
  creditorId: string;
  totalCents: number;
  items: RefItem[];
}

/** Equal split rule from the spec. Participant order matters. */
export function equalShares(amount: number, payer: string, participants: string[]): Record<string, number> {
  const n = participants.length;
  const base = Math.floor(amount / n);
  const r = amount % n;
  const out: Record<string, number> = {};
  const payerIn = participants.includes(payer);
  participants.forEach((p, i) => {
    if (payerIn) out[p] = p === payer ? base + r : base;
    else out[p] = base + (i < r ? 1 : 0);
  });
  return out;
}

export function trimReceipt(r: string | null | undefined): string | null {
  if (r === undefined || r === null) return null;
  const t = r.trim();
  return t === "" ? null : t;
}

export function trimNote(n: string | null | undefined): string | null {
  return trimReceipt(n);
}

export function sharesFor(input: RefExpenseInput): Record<string, number> {
  if (input.split.type === "equal") return equalShares(input.amountCents, input.paidBy, input.split.participants);
  return { ...input.split.shares };
}

export type RefOutcome<T> = ({ ok: true } & T) | { ok: false; code: "OVERPAYMENT" };

export class RefModel {
  people: { id: string; name: string }[] = [];
  expenses: RefExpense[] = []; // creation order
  settlements: RefSettlement[] = []; // creation order
  nextPerson = 1;
  nextExpense = 1;
  nextSettlement = 1;
  seq = 1;

  addPerson(name: string): string {
    const id = "p" + this.nextPerson++;
    this.people.push({ id, name: name.trim() });
    return id;
  }

  ids(): string[] {
    return this.people.map((p) => p.id);
  }

  /** shareOf(a, b): what a owes b from b's bills. */
  private static shareOf(expenses: RefExpense[], a: string, b: string): number {
    let t = 0;
    for (const e of expenses) if (e.paidBy === b && a !== b && e.shares[a] !== undefined) t += e.shares[a];
    return t;
  }

  /** paid(a, b): sum of settlements from a to b. */
  private static paidOf(settlements: RefSettlement[], a: string, b: string): number {
    let t = 0;
    for (const s of settlements) if (s.from === a && s.to === b) t += s.amount;
    return t;
  }

  private static netIn(expenses: RefExpense[], settlements: RefSettlement[], a: string, b: string): number {
    return (
      RefModel.shareOf(expenses, a, b) -
      RefModel.shareOf(expenses, b, a) -
      RefModel.paidOf(settlements, a, b) +
      RefModel.paidOf(settlements, b, a)
    );
  }

  /** net(a, b), may be negative; net(a, b) == -net(b, a). */
  net(a: string, b: string): number {
    return RefModel.netIn(this.expenses, this.settlements, a, b);
  }

  /** Netted amount a owes b: max(0, net(a, b)). */
  owed(d: string, c: string): number {
    return Math.max(0, this.net(d, c));
  }

  /** Netted owed amount computed over expenses only (settlements ignored). */
  owedExpensesOnly(d: string, c: string): number {
    return Math.max(0, RefModel.netIn(this.expenses, [], d, c));
  }

  /**
   * Balance computed straight from expenses and settlements, without any pairwise logic:
   * what others owe p for p's bills, minus p's own shares of others' bills, plus payments
   * p made, minus payments p received. Must equal the old-rule balance.
   */
  balanceDirect(p: string): number {
    let t = 0;
    for (const e of this.expenses) {
      if (e.paidBy === p) {
        for (const [q, v] of Object.entries(e.shares)) if (q !== p) t += v;
      } else if (e.shares[p] !== undefined) {
        t -= e.shares[p];
      }
    }
    for (const s of this.settlements) {
      if (s.from === p) t += s.amount;
      if (s.to === p) t -= s.amount;
    }
    return t;
  }

  /**
   * True if the OLD rule (per-direction amounts, shareOf - paid, must stay >= 0) would
   * have rejected this state. Used only to make sure the generators reach those cases.
   */
  oldRuleViolated(): boolean {
    for (const a of this.people)
      for (const b of this.people)
        if (a.id !== b.id && RefModel.shareOf(this.expenses, a.id, b.id) - RefModel.paidOf(this.settlements, a.id, b.id) < 0) return true;
    return false;
  }

  private build(id: string, seq: number, input: RefExpenseInput): RefExpense {
    const shares = sharesFor(input);
    return {
      id,
      seq,
      description: input.description.trim(),
      amount: input.amountCents,
      paidBy: input.paidBy,
      date: input.date,
      splitType: input.split.type,
      participants: input.split.type === "equal" ? input.split.participants.slice() : Object.keys(input.split.shares),
      shares,
      receiptUrl: trimReceipt(input.receiptUrl),
      note: input.note ?? null,
    };
  }

  addExpense(input: RefExpenseInput): RefOutcome<{ expense: RefExpense }> {
    const e = this.build("e" + this.nextExpense, this.seq, input);
    this.nextExpense++;
    this.seq++;
    this.expenses.push(e);
    return { ok: true, expense: e };
  }

  updateExpense(id: string, input: RefExpenseInput): RefOutcome<{ expense: RefExpense }> {
    const idx = this.expenses.findIndex((e) => e.id === id);
    if (idx < 0) throw new Error("model: unknown expense " + id);
    const e = this.build(id, this.expenses[idx].seq, input);
    const next = this.expenses.slice();
    next[idx] = e;
    this.expenses = next; // netting: no OVERPAYMENT check on update
    return { ok: true, expense: e };
  }

  deleteExpense(id: string): RefOutcome<{}> {
    const next = this.expenses.filter((e) => e.id !== id);
    if (next.length === this.expenses.length) throw new Error("model: unknown expense " + id);
    this.expenses = next; // netting: no OVERPAYMENT check on delete
    return { ok: true };
  }

  addSettlement(input: {
    from: string;
    to: string;
    amountCents: number;
    date: string;
    note?: string | null;
  }): RefOutcome<{ settlement: RefSettlement }> {
    if (input.amountCents > this.owed(input.from, input.to)) return { ok: false, code: "OVERPAYMENT" };
    const s: RefSettlement = {
      id: "s" + this.nextSettlement++,
      seq: this.seq++,
      from: input.from,
      to: input.to,
      amount: input.amountCents,
      date: input.date,
      note: trimNote(input.note),
    };
    this.settlements.push(s);
    return { ok: true, settlement: s };
  }

  deleteSettlement(id: string): void {
    const n = this.settlements.filter((s) => s.id !== id);
    if (n.length === this.settlements.length) throw new Error("model: unknown settlement " + id);
    this.settlements = n;
  }

  summary(p: string): RefSummary {
    const order = (q: string) => this.people.findIndex((x) => x.id === q);
    const pay: { personId: string; amountCents: number }[] = [];
    const request: { personId: string; amountCents: number }[] = [];
    for (const q of this.people) {
      if (q.id === p) continue;
      const a = this.owed(p, q.id);
      if (a > 0) pay.push({ personId: q.id, amountCents: a });
      const b = this.owed(q.id, p);
      if (b > 0) request.push({ personId: q.id, amountCents: b });
    }
    const cmp = (x: { personId: string; amountCents: number }, y: { personId: string; amountCents: number }) =>
      y.amountCents - x.amountCents || order(x.personId) - order(y.personId);
    pay.sort(cmp);
    request.sort(cmp);
    const payTotalCents = pay.reduce((s, x) => s + x.amountCents, 0);
    const requestTotalCents = request.reduce((s, x) => s + x.amountCents, 0);
    return { pay, request, payTotalCents, requestTotalCents, balanceCents: requestTotalCents - payTotalCents };
  }

  breakdown(d: string, c: string): RefBreakdown {
    const rows: { date: string; seq: number; item: RefItem }[] = [];
    for (const e of this.expenses) {
      if (e.paidBy === c && d !== c && e.shares[d] !== undefined)
        rows.push({
          date: e.date,
          seq: e.seq,
          item: {
            kind: "expense",
            expenseId: e.id,
            date: e.date,
            description: e.description,
            expenseAmountCents: e.amount,
            shareCents: e.shares[d],
            receiptUrl: e.receiptUrl,
            note: e.note,
            paidBy: c,
            effectCents: e.shares[d],
          },
        });
      else if (e.paidBy === d && d !== c && e.shares[c] !== undefined)
        rows.push({
          date: e.date,
          seq: e.seq,
          item: {
            kind: "expense",
            expenseId: e.id,
            date: e.date,
            description: e.description,
            expenseAmountCents: e.amount,
            shareCents: e.shares[c],
            receiptUrl: e.receiptUrl,
            note: e.note,
            paidBy: d,
            effectCents: -e.shares[c],
          },
        });
    }
    for (const s of this.settlements) {
      if ((s.from === d && s.to === c) || (s.from === c && s.to === d))
        rows.push({
          date: s.date,
          seq: s.seq,
          item: {
            kind: "settlement",
            settlementId: s.id,
            date: s.date,
            amountCents: s.amount,
            note: s.note,
            from: s.from,
            to: s.to,
            effectCents: s.from === d ? -s.amount : s.amount,
          },
        });
    }
    rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq));
    return { debtorId: d, creditorId: c, totalCents: this.net(d, c), items: rows.map((r) => r.item) };
  }
}
