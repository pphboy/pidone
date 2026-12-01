export const formatRate = (value: number | null | undefined, locale: string, unknown: string) =>
  value == null ? unknown : `${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

const tokenUnits = [
  { value: 1_000_000_000, suffix: "B" },
  { value: 1_000_000, suffix: "M" },
  { value: 1_000, suffix: "K" },
  { value: 1, suffix: "" },
] as const;

// Decimal K/M/B for token counts. Values round to at most two decimals and
// carry into the next unit (999,995 -> 1M) so a compact label never reads
// 1000K or 1000M. Null stays unknown for the caller's own wording.
export function formatToken(
  value: number | null | undefined,
  locale: string = "en-US",
): string | null {
  if (value == null) return null;
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  if (!Number.isFinite(absolute)) return String(value);
  let index = tokenUnits.findIndex((unit) => absolute >= unit.value);
  if (index < 0) index = tokenUnits.length - 1;
  const scaled = (unit: (typeof tokenUnits)[number]) =>
    Math.floor((absolute / unit.value) * 100 + 0.5 + 1e-9) / 100;
  let rounded = scaled(tokenUnits[index]!);
  while (index > 0 && rounded >= 1000) {
    index--;
    rounded = scaled(tokenUnits[index]!);
  }
  return `${sign}${rounded.toLocaleString(locale, {
    maximumFractionDigits: 2,
  })}${tokenUnits[index]!.suffix}`;
}
