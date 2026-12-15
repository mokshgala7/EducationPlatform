/** Exact rational arithmetic for scoring and classification (no floating point). */
const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
};

export class Q {
  readonly n: bigint;
  readonly d: bigint;
  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) throw new RangeError("Division by zero");
    if (d < 0n) [n, d] = [-n, -d];
    const g = gcd(n, d) || 1n;
    this.n = n / g;
    this.d = d / g;
  }
  /** Parses "a/b", an integer, or a plain decimal string such as "0.75". Numbers are read through their decimal string. */
  static of(value: Q | string | number | bigint): Q {
    if (value instanceof Q) return value;
    if (typeof value === "bigint") return new Q(value);
    const text = typeof value === "number" ? numberText(value) : value.trim();
    const fraction = /^([+-]?\d+)\/(\d+)$/.exec(text);
    if (fraction) return new Q(BigInt(fraction[1]), BigInt(fraction[2]));
    const decimal = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
    if (!decimal) throw new TypeError(`Not an exact rational: ${text}`);
    const digits = decimal[3] ?? "";
    const n = BigInt(decimal[2] + digits) * (decimal[1] === "-" ? -1n : 1n);
    return new Q(n, 10n ** BigInt(digits.length));
  }
  add(o: Q | string | number) { const b = Q.of(o); return new Q(this.n * b.d + b.n * this.d, this.d * b.d); }
  sub(o: Q | string | number) { const b = Q.of(o); return new Q(this.n * b.d - b.n * this.d, this.d * b.d); }
  mul(o: Q | string | number) { const b = Q.of(o); return new Q(this.n * b.n, this.d * b.d); }
  div(o: Q | string | number) { const b = Q.of(o); return new Q(this.n * b.d, this.d * b.n); }
  cmp(o: Q | string | number) { const b = Q.of(o); const x = this.n * b.d, y = b.n * this.d; return x < y ? -1 : x > y ? 1 : 0; }
  lt(o: Q | string | number) { return this.cmp(o) < 0; }
  lte(o: Q | string | number) { return this.cmp(o) <= 0; }
  gt(o: Q | string | number) { return this.cmp(o) > 0; }
  gte(o: Q | string | number) { return this.cmp(o) >= 0; }
  eq(o: Q | string | number) { return this.cmp(o) === 0; }
  abs() { return this.n < 0n ? new Q(-this.n, this.d) : this; }
  isZero() { return this.n === 0n; }
  toString() { return this.d === 1n ? String(this.n) : `${this.n}/${this.d}`; }
  /** For storage and charts only – never used for a decision. */
  toNumber() { return Number(this.n) / Number(this.d); }
  /** Truncates (never rounds) to `places` decimals: 7.999 → "7.99", 8.009 → "8.00". */
  truncate(places = 2) {
    const scale = 10n ** BigInt(places);
    let scaled = (this.n * scale) / this.d; // BigInt division truncates toward zero
    if (this.n < 0n && scaled * this.d !== this.n * scale) scaled -= 1n; // floor for negatives
    if (places === 0) return scaled.toString();
    const negative = scaled < 0n;
    const digits = (negative ? -scaled : scaled).toString().padStart(places + 1, "0");
    return (negative ? "-" : "") + digits.slice(0, -places) + "." + digits.slice(-places);
  }
}

function numberText(value: number) {
  if (!Number.isFinite(value)) throw new TypeError("Not a finite number");
  const text = String(value);
  if (/e/i.test(text)) throw new TypeError(`Exponent notation is not accepted: ${text}`);
  return text;
}

export const ZERO = new Q(0n);
export const sum = (values: Q[]) => values.reduce((total, v) => total.add(v), ZERO);
export const display = (value: Q | null) => (value ? { display: value.truncate(2), exact: value.toString() } : null);
