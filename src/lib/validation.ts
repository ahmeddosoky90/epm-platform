/** Shared input rules. Every date, amount and partial update goes through these so the same mistake cannot reappear per route. */
import { z } from "zod";

/** Plans, charts and capacity are worked out day by day, so a date centuries away would keep the server busy for everyone. */
const MIN_YEAR = 1970, MAX_YEAR = 2100;
export const inDateRange = (d: Date) => d.getUTCFullYear() >= MIN_YEAR && d.getUTCFullYear() <= MAX_YEAR;
/** True when two dates are at most this many days apart. */
export const withinDays = (start: Date, end: Date, days: number) => end.getTime() - start.getTime() <= days * 86400000;

/** True only for dates that exist (rejects 31 February and month 13) in a year people plan for. */
export function isRealDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && inDateRange(d) && d.toISOString().slice(0, 10) === v;
}
/** YYYY-MM-DD that exists in the calendar. */
export const isoDate = z.string().refine(isRealDate, "Enter a real date (YYYY-MM-DD)");

/** Anything else makes the browser and the server fail when they format an amount. */
export const currencyCode = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code such as EGP");

/** Largest amount accepted from users. Columns are Decimal(18,2), so this leaves room for currency conversion and totals. */
export const MAX_AMOUNT = 999_999_999_999.99;
const AMOUNT_TEXT = "Use a number with up to 2 decimals";
const amountText = z.union([z.string(), z.number()]).transform((v) => String(v).trim());
const inRange = (v: string) => Math.abs(Number(v)) <= MAX_AMOUNT;
const TOO_LARGE = "The amount is too large (maximum 999,999,999,999.99)";
/** Zero or more, up to 2 decimals. Output is a string for Decimal. */
export const amount = amountText.pipe(z.string().regex(/^\d+(\.\d{1,2})?$/, `${AMOUNT_TEXT}, zero or more`).refine(inRange, TOO_LARGE));
/** May be negative (for example the financial impact of a change that saves money). */
export const signedAmount = amountText.pipe(z.string().regex(/^-?\d+(\.\d{1,2})?$/, AMOUNT_TEXT).refine(inRange, TOO_LARGE));

type Undefaulted<T> = T extends z.ZodDefault<infer I> ? I : T;
type PatchShape<S extends z.ZodRawShape> = { [K in keyof S]: z.ZodOptional<Undefaulted<S[K]> & z.ZodType> };
/**
 * Schema for a partial update. Plain `.partial()` keeps `.default()` values, so a PATCH that only sends
 * a due date would also reset the priority to its default. Here an absent field stays absent.
 */
export function patchOf<S extends z.ZodRawShape>(schema: z.ZodObject<S>): z.ZodObject<PatchShape<S>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, f] of Object.entries(schema.shape)) shape[k] = (f instanceof z.ZodDefault ? (f.unwrap() as z.ZodType) : (f as z.ZodType)).optional();
  return z.object(shape) as unknown as z.ZodObject<PatchShape<S>>;
}
