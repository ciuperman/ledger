export function parseCellNumber(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, "");
  if (!text || text === "—") return null;
  const normalized = text.includes(",") && !text.includes(".") ? text.replace(",", ".") : text.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function formatResult(value: number): string {
  if (!Number.isFinite(value)) return "";
  const rounded = Math.round(value * 10000) / 10000;
  return String(rounded);
}

export function formatBatch(prefix: string, pad: number, n: number): string {
  return `${prefix}${String(Math.max(0, n)).padStart(Math.max(1, pad), "0")}`;
}

export function sanitizeNumber(raw: string): string {
  const cleaned = raw.replace(/[^\d,.-]/g, "");
  const negative = cleaned.startsWith("-");
  const body = cleaned.replace(/-/g, "");
  const dot = body.includes(".") ? "." : body.includes(",") ? "," : "";
  const [whole, ...rest] = body.split(/[.,]/);
  const fraction = rest.join("");
  return `${negative ? "-" : ""}${whole ?? ""}${dot}${fraction}`;
}

export function formulaResult(formula: string, lookup: (name: string) => number | null): string {
  if (!formula.trim()) return "";
  try {
    return formatResult(new Expr(formula, lookup).parse());
  } catch {
    return "—";
  }
}

export function headerIndex(headers: string[], name: string): number | null {
  const wanted = name.trim();
  if (!wanted) return null;
  const exact = headers.findIndex((header) => header.trim() === wanted);
  if (exact >= 0) return exact;
  const lower = wanted.toLowerCase();
  const loose = headers.findIndex((header) => header.trim().toLowerCase() === lower);
  return loose >= 0 ? loose : null;
}

type Spec = { kind: string; formula?: string } | null | undefined;

export function rowFormula(
  rows: string[][],
  cols: Spec[] | undefined,
  row: number,
  col: number,
  stack = new Set<number>(),
): string {
  const spec = cols?.[col];
  const raw = rows[row]?.[col] ?? "";
  if (!spec || spec.kind !== "formula") return raw;
  if (!spec.formula?.trim()) return "";
  if (stack.has(col)) return "—";
  stack.add(col);
  let blank = false;
  const shown = formulaResult(spec.formula, (name) => {
    const target = headerIndex(rows[0] ?? [], name);
    if (target == null) return null;
    const value = rowFormula(rows, cols, row, target, stack);
    if (!value.trim()) {
      blank = true;
      return 0;
    }
    return parseCellNumber(value);
  });
  stack.delete(col);
  return blank ? "" : shown;
}

class Expr {
  private i = 0;
  private readonly source: string;
  private readonly lookup: (name: string) => number | null;

  constructor(source: string, lookup: (name: string) => number | null) {
    this.source = source;
    this.lookup = lookup;
  }

  parse(): number {
    const value = this.expr();
    this.skip();
    if (this.i < this.source.length) throw new Error("tail");
    return value;
  }

  private skip() {
    while (this.source[this.i] === " " || this.source[this.i] === "\t") this.i += 1;
  }

  private expr(): number {
    let value = this.term();
    for (;;) {
      this.skip();
      const op = this.source[this.i];
      if (op !== "+" && op !== "-") break;
      this.i += 1;
      const right = this.term();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  }

  private term(): number {
    let value = this.factor();
    for (;;) {
      this.skip();
      const op = this.source[this.i];
      if (op !== "*" && op !== "/") break;
      this.i += 1;
      const right = this.factor();
      if (op === "/" && right === 0) throw new Error("div0");
      value = op === "*" ? value * right : value / right;
    }
    return value;
  }

  private factor(): number {
    this.skip();
    const ch = this.source[this.i];
    if (ch === "+" || ch === "-") {
      this.i += 1;
      const value = this.factor();
      return ch === "-" ? -value : value;
    }
    if (ch === "(") {
      this.i += 1;
      const value = this.expr();
      this.skip();
      if (this.source[this.i] !== ")") throw new Error("paren");
      this.i += 1;
      return value;
    }
    if (ch === "{") {
      const end = this.source.indexOf("}", this.i + 1);
      if (end < 0) throw new Error("brace");
      const name = this.source.slice(this.i + 1, end);
      this.i = end + 1;
      const value = this.lookup(name);
      if (value == null) throw new Error("ref");
      return value;
    }
    const start = this.i;
    if (ch && /[\d.]/.test(ch)) {
      this.i += 1;
      while (this.i < this.source.length && /[\d.]/.test(this.source[this.i] ?? "")) this.i += 1;
      const raw = this.source.slice(start, this.i);
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(raw)) throw new Error("num");
      return Number(raw);
    }
    throw new Error("factor");
  }
}
