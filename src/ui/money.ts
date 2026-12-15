export type AmountErrorCode = "EMPTY" | "INVALID_FORMAT" | "TOO_MANY_DECIMALS" | "ZERO" | "TOO_LARGE";

const MAX_CENTS = 100_000_000;

function withCommas(whole: number): string {
  const s = String(whole);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ",";
    out += s[i];
  }
  return out;
}

function pad2(n: number): string {
  return n < 10 ? "0" + n : String(n);
}

export function formatCents(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return (neg ? "-" : "") + "$" + withCommas(whole) + "." + pad2(frac);
}

export function formatSignedCents(cents: number): string {
  if (cents > 0) return "+" + formatCents(cents);
  if (cents < 0) return formatCents(cents);
  return "$0.00";
}

export function centsToInput(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  return (neg ? "-" : "") + Math.floor(abs / 100) + "." + pad2(abs % 100);
}

export function parseAmount(
  text: string,
): { ok: true; cents: number } | { ok: false; code: AmountErrorCode } {
  let t = String(text).trim();
  if (t.startsWith("$")) t = t.slice(1);
  if (t === "") return { ok: false, code: "EMPTY" };
  if (/^\d+\.\d{3,}$/.test(t)) return { ok: false, code: "TOO_MANY_DECIMALS" };
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { ok: false, code: "INVALID_FORMAT" };
  const [wholeRaw, fracRaw = ""] = t.split(".");
  const whole = wholeRaw.replace(/^0+(?=\d)/, "");
  if (whole.length > 10) return { ok: false, code: "TOO_LARGE" };
  const cents = Number(whole) * 100 + Number((fracRaw + "00").slice(0, 2));
  if (cents === 0) return { ok: false, code: "ZERO" };
  if (cents > MAX_CENTS) return { ok: false, code: "TOO_LARGE" };
  return { ok: true, cents };
}
