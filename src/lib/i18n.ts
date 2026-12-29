import { AR, AR_PLURALS } from "./i18n-ar";
import * as fmt from "./format";

/**
 * Interface text in English and Arabic. The English text is the key, so a missing translation shows English.
 * The language is chosen per user (profile or the account menu) and stored in the `epm_lang` cookie; Arabic
 * switches the document to right-to-left. Client components use `useT()`, server components `await getT()`.
 *
 *   tr("Save")                       plain text
 *   tr("{0} issues", n)              values; "1 issues" becomes "1 issue"
 *   Arabic "{0:issue}"               the number with the right plural form of a word from AR_PLURALS
 */
export type Lang = "en" | "ar";
type Arg = string | number | boolean | null | undefined | { toFixed(n?: number): string };
const show = (a: Arg) => (a == null || typeof a === "boolean" ? "" : String(a));
const SINGULAR: Record<string, string> = { issues: "issue", bugs: "bug", days: "day", projects: "project", programs: "program", sprints: "sprint", items: "item", points: "point", tasks: "task", dependencies: "dependency", users: "user", versions: "version", rows: "row", transitions: "transition", warnings: "warning", sessions: "session", hours: "hour", "closed sprints": "closed sprint", "checklist items": "checklist item", exceptions: "exception", people: "person" };
const ONE = new RegExp(`(?<![\\d.,/-])1 (${Object.keys(SINGULAR).sort((a, b) => b.length - a.length).join("|")})\\b`, "g");

export function arCount(n: number, word: string): string {
  const [one, two, few, many] = AR_PLURALS[word]; const r = Math.abs(n) % 100;
  if (n === 1) return `${one} واحد${/ة$/.test(one) ? "ة" : ""}`; if (n === 2) return two;
  return `${n} ${r >= 3 && r <= 10 ? few : r >= 11 ? many : one}`;
}
// Codes such as IN_REVIEW or "in review" use the text of "In Review"
const fold = (s: string) => s.toLowerCase().replace(/_/g, " ");
let folded: Map<string, string> | undefined;
const loose = () => (folded ??= new Map(Object.entries(AR).reverse().map(([k, v]) => [fold(k), v])));
const missing = (k: string) => { const m = /^(.+) not found$/.exec(k); return m ? `${translate("ar", m[1])}: غير موجود` : undefined; };
export function translate(lang: Lang, s: string, args: Arg[] = []): string {
  if (lang === "ar") {
    const k = s.trim(); const a = AR[k] ?? loose().get(fold(k)) ?? missing(k);
    if (a !== undefined) s = s.replace(k, () => a);
    return args.length ? s.replace(/\{(\d)(?::([a-z]+))?\}/g, (_, i, w) => { const v = args[+i]; return w && AR_PLURALS[w] && v != null && v !== "" && !isNaN(Number(v)) ? arCount(Number(v), w) : show(v); }) : s;
  }
  return args.length ? s.replace(/\{(\d)\}/g, (_, i) => show(args[+i])).replace(ONE, (_, w: string) => `1 ${SINGULAR[w]}`) : s;
}
export interface Tr {
  <T>(s: T, ...args: Arg[]): T extends string ? string : T;
  lang: Lang;
  money: (v: unknown, currency?: string, locale?: string, compact?: boolean) => string;
  num: typeof fmt.num; date: (d: Date | string | null | undefined, tz?: string) => string; dateTime: (d: Date | string | null | undefined, tz?: string) => string;
  ago: (d: Date | string) => string; minutes: (m: number | null | undefined) => string;
}
const made = new Map<Lang, Tr>();
export function makeT(lang: Lang): Tr {
  if (!made.has(lang)) made.set(lang, Object.assign((s: unknown, ...args: Arg[]) => (typeof s === "string" ? translate(lang, s, args) : s), {
    lang, num: fmt.num,
    money: (v: unknown, c?: string, _l?: string, compact?: boolean) => fmt.money(v, c, lang, compact),
    date: (d: Date | string | null | undefined, tz?: string) => fmt.date(d, tz, lang), dateTime: (d: Date | string | null | undefined, tz?: string) => fmt.dateTime(d, tz, lang),
    ago: (d: Date | string) => fmt.ago(d, lang), minutes: (m: number | null | undefined) => fmt.minutes(m, lang),
  }) as unknown as Tr);
  return made.get(lang)!;
}
export const langFrom = (v: string | undefined): Lang => (v === "ar" ? "ar" : "en");
