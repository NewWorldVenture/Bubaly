/** Usage figures in the units people read them in. Pure. */
import type { Unit } from './catalog';

export function fmtUsage(unit: Unit | string, value: number, fmtNumber: (n: number) => string): string {
  if (unit === 'bytes') {
    if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(value >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
    return `${Math.round(value / 1024 ** 2)} MB`;
  }
  return fmtNumber(Math.round(value));
}

/** Whole percent, never shown as 100 until the ceiling is really reached. */
export function fmtPct(fraction: number): number {
  const pct = Math.floor(fraction * 100);
  return fraction < 1 ? Math.min(pct, 99) : pct;
}

/** "$25" or "$12.50": list prices in US dollars. */
export function fmtUsd(amount: number): string {
  const text = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return '$' + text;
}
