/**
 * Shift a 5-field cron written in local time to UTC by a fixed offset. Minutes and hours are expanded
 * to explicit values; a shift across midnight moves the day of week, and hours that land on different
 * UTC days (or need different minute sets) become separate cron lines, which GitHub Actions accepts as a list.
 */

export class ConvertError extends Error {}

function expand(field: string, min: number, max: number): number[] {
  const out = new Set<number>();
  for (const part of field.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new ConvertError(`"${part}" can't be converted; use numbers, ranges, lists and steps`);
    const step = m[2] ? Number(m[2]) : 1;
    let lo = min;
    let hi = max;
    if (m[1] !== "*") {
      const [a, b] = (m[1] as string).split("-").map(Number) as [number, number?];
      lo = a;
      hi = b ?? (m[2] ? max : a);
    }
    if (lo < min || hi > max || lo > hi || step < 1) throw new ConvertError(`"${part}" is out of range ${min}-${max}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

/** [0,1,2,5,7,8,9] → "0-2,5,7-9" */
export function compress(values: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < values.length; ) {
    let j = i;
    while (j + 1 < values.length && (values[j + 1] as number) === (values[j] as number) + 1) j++;
    const a = values[i] as number;
    const b = values[j] as number;
    out.push(j - i >= 2 ? `${a}-${b}` : j > i ? `${a},${b}` : `${a}`);
    i = j + 1;
  }
  return out.join(",");
}

function shiftDow(dow: string, shift: number): string {
  if (shift === 0 || dow === "*") return dow;
  const days = expand(dow.replace(/7/g, "0"), 0, 6).map((d) => (((d + shift) % 7) + 7) % 7);
  return compress([...new Set(days)].sort((a, b) => a - b));
}

/** offsetMinutes: local = UTC + offset (Asia/Kolkata is +330). */
export function localCronToUtc(expr: string, offsetMinutes: number): string[] {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new ConvertError("only 5-field expressions can be converted");
  const [minF, hourF, dom, mon, dow] = parts as [string, string, string, string, string];
  const minutes = expand(minF, 0, 59);
  const hours = expand(hourF, 0, 23);
  if (!/^[\d,*/-]+$/.test(dow)) throw new ConvertError("day-of-week names can't be shifted; use numbers 0-6");

  // (shift in days) → minute → set of UTC hours
  const groups = new Map<number, Map<number, Set<number>>>();
  for (const h of hours)
    for (const m of minutes) {
      const total = h * 60 + m - offsetMinutes;
      const shift = Math.floor(total / 1440);
      const t = ((total % 1440) + 1440) % 1440;
      const byMin = groups.get(shift) ?? new Map<number, Set<number>>();
      const hs = byMin.get(t % 60) ?? new Set<number>();
      hs.add(Math.floor(t / 60));
      byMin.set(t % 60, hs);
      groups.set(shift, byMin);
    }
  if ((dom !== "*" || mon !== "*") && [...groups.keys()].some((s) => s !== 0))
    throw new ConvertError(
      "the time crosses midnight in UTC, which would move the day of month; only day of week can be shifted",
    );

  const lines: string[] = [];
  for (const shift of [...groups.keys()].sort((a, b) => a - b)) {
    // Minutes that share the same hour set go on one line.
    const byHours = new Map<string, number[]>();
    for (const [m, hs] of groups.get(shift) as Map<number, Set<number>>) {
      const key = compress([...hs].sort((a, b) => a - b));
      byHours.set(key, [...(byHours.get(key) ?? []), m]);
    }
    for (const [h, ms] of [...byHours].sort((a, b) => (a[1][0] as number) - (b[1][0] as number)))
      lines.push(`${compress(ms.sort((a, b) => a - b))} ${h} ${dom} ${mon} ${shiftDow(dow, shift)}`);
  }
  return lines;
}
