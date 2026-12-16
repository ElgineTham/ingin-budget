export type Route =
  | { name: "dashboard" }
  | { name: "breakdown"; debtorId: string; creditorId: string; viewerId: string | null }
  | { name: "history" }
  | { name: "expense-new" }
  | { name: "expense-edit"; expenseId: string }
  | { name: "payment-new"; from: string | null; to: string | null; amountCents: number | null }
  | { name: "backup" }
  | { name: "not-found" };

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function parseRoute(hash: string): Route {
  const h = typeof hash === "string" ? hash : "";
  if (h === "" || h === "#" || h === "#/") return { name: "dashboard" };
  if (!h.startsWith("#/")) return { name: "not-found" };
  const qi = h.indexOf("?");
  const path = qi < 0 ? h.slice(2) : h.slice(2, qi);
  const query = qi < 0 ? null : h.slice(qi + 1);
  const parts = path.split("/");

  if (path === "payment/new") {
    let from: string | null = null;
    let to: string | null = null;
    let amountCents: number | null = null;
    if (query) {
      for (const pair of query.split("&")) {
        const ei = pair.indexOf("=");
        if (ei < 0) continue;
        const k = pair.slice(0, ei);
        const v = safeDecode(pair.slice(ei + 1));
        if (k === "from" && v !== "") from = v;
        else if (k === "to" && v !== "") to = v;
        else if (k === "amount" && /^\d+$/.test(v)) {
          const n = Number(v);
          amountCents = Number.isSafeInteger(n) && n > 0 ? n : null;
        }
      }
    }
    return { name: "payment-new", from, to, amountCents };
  }
  if (query !== null && !(parts.length === 3 && parts[0] === "breakdown")) return { name: "not-found" };

  if (path === "history") return { name: "history" };
  if (path === "backup") return { name: "backup" };
  if (path === "expense/new") return { name: "expense-new" };
  if (parts.length === 3 && parts[0] === "expense" && parts[1] !== "" && parts[2] === "edit") {
    return { name: "expense-edit", expenseId: parts[1] };
  }
  if (parts.length === 3 && parts[0] === "breakdown" && parts[1] !== "" && parts[2] !== "") {
    let viewerId: string | null = null;
    if (query) {
      for (const pair of query.split("&")) {
        const ei = pair.indexOf("=");
        if (ei < 0) continue;
        if (pair.slice(0, ei) !== "as") continue;
        const v = safeDecode(pair.slice(ei + 1));
        if (v !== "") {
          viewerId = v;
          break;
        }
      }
    }
    return { name: "breakdown", debtorId: parts[1], creditorId: parts[2], viewerId };
  }
  return { name: "not-found" };
}
