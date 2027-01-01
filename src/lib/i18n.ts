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
const fill = (s: string, args: Arg[]) => s.replace(/\{(\d)(?::([a-z]+))?\}/g, (_, i, w) => { const v = args[+i]; return w && AR_PLURALS[w] && v != null && v !== "" && !isNaN(Number(v)) ? arCount(Number(v), w) : show(v); });
export function translate(lang: Lang, s: string, args: Arg[] = []): string {
  if (lang === "ar") {
    const k = s.trim(); const a = AR[k] ?? loose().get(fold(k)) ?? missing(k);
    if (a !== undefined) s = s.replace(k, () => a);
    return args.length ? fill(s, args) : s;
  }
  return args.length ? s.replace(/\{(\d)\}/g, (_, i) => show(args[+i])).replace(ONE, (_, w: string) => `1 ${SINGULAR[w]}`) : s;
}
/**
 * Sentences the server composes and stores or returns whole (notifications, governance exceptions). Each captured
 * part is translated by itself, so a stage name inside a sentence is Arabic too while keys and titles stay as they are.
 */
const MESSAGES: [RegExp, string][] = [
  [/^The file is not valid CSV: more than (\d+) (rows|columns)$/, "ملف CSV غير صالح: أكثر من {0} من {1}"], [/^Cannot find the mail server (\S+)$/, "تعذر العثور على خادم البريد {0}"],
  [/^This message is larger than (\d+) MB\. Open it in your mail program\.$/, "هذه الرسالة أكبر من {0} ميغابايت. افتحها في برنامج البريد."], [/^The file is larger than (\d+) MB\. Choose a smaller file\.$/, "الملف أكبر من {0} ميغابايت. اختر ملفًا أصغر."],
  [/^The file has more than (\d+) tasks$/, "يحتوي الملف على أكثر من {0} مهمة"], [/^The file has more than (\d+) links between tasks$/, "يحتوي الملف على أكثر من {0} رابط بين المهام"], [/^The file has more than (\d+) resource assignments$/, "يحتوي الملف على أكثر من {0} تعيين للموارد"],
  [/^Every task needs its own UID\. This one is (?:used twice|missing): (.*)$/, "تحتاج كل مهمة إلى معرّف UID خاص بها. المعرّف مكرر أو مفقود: {0}"],
  [/^(.+) — reference ([0-9a-f]{16})$/, "{0} — المرجع {1}"],
  [/^Approval needed: ([^·]+) · (.+)$/, "مطلوب موافقتك: {0} · {1}"], [/^Approval needed: (.+)$/, "مطلوب موافقتك: {0}"], [/^Approval delegated to you: (.+)$/, "فُوّضت إليك موافقة: {0}"],
  [/^Change request (\S+) needs review$/, "طلب التغيير {0} يحتاج إلى مراجعة"], [/^(.+) was assigned to you$/, "أُسند إليك {0}"], [/^Dependency (\S+) is blocked$/, "الاعتمادية {0} معطلة"],
  [/^(\S+) depends on it$/, "يعتمد عليها {0}"], [/^(\S+) moved to (.+)$/, "نُقل {0} إلى {1}"], [/^(.+) mentioned you on (\S+)$/, "أشار إليك {0} في {1}"], [/^New comment on (\S+)$/, "تعليق جديد على {0}"],
  [/^(\S+): milestone "(.+)" is past due$/, "{0}: تجاوز المعلم «{1}» موعده"], [/^(\S+): milestone "(.+)" is due within 7 days$/, "{0}: يحل موعد المعلم «{1}» خلال 7 أيام"],
  [/^(\S+): (.+) is waiting for your decision$/, "{0}: {1} في انتظار قرارك"], [/^(\S+): risk response overdue$/, "{0}: الاستجابة للخطر متأخرة"], [/^(\S+): status report due$/, "{0}: حان موعد تقرير الحالة"], [/^(\S+) is overdue$/, "{0} متأخر"],
  [/^Last report (?:was )?(\d+) days ago$/, "آخر تقرير منذ {0:day}"], [/^In (.+) without "(.+)" approval$/, "في مرحلة {0} دون اعتماد «{1}»"], [/^(.+) expired (\d{4}-\d\d-\d\d)$/, "انتهت صلاحية {0} في {1}"],
  [/^(.+) awaiting decision for (\d+) days$/, "{0} في انتظار القرار منذ {1:day}"], [/^(.+) not uploaded although "(.+)" is approved$/, "لم يُرفع {0} رغم اعتماد «{1}»"],
  [/^Projects that use this workflow: (\d+)\. Assign them another one first\.$/, "عدد المشاريع التي تستخدم مسار العمل هذا: {0}. أسند إليها مسارًا آخر أولًا."], [/^Issues planned for this version: (\d+)\. Move them to another version first\.$/, "عدد البنود المخططة لهذا الإصدار: {0}. انقلها إلى إصدار آخر أولًا."],
  [/^Users who still have this role: (\d+)$/, "عدد المستخدمين الذين لديهم هذا الدور: {0}"], [/^Issues in this status: (\d+)\. Move them first\.$/, "عدد البنود في هذه الحالة: {0}. انقلها أولًا."], [/^Projects linked to this objective: (\d+)$/, "عدد المشاريع المرتبطة بهذا الهدف: {0}"],
  [/^Projects in this stage: (\d+)$/, "عدد المشاريع في هذه المرحلة: {0}"], [/^Project gates that already use this definition: (\d+)$/, "عدد بوابات المشاريع التي تستخدم هذا التعريف: {0}"], [/^Issues of this type: (\d+)$/, "عدد البنود من هذا النوع: {0}"], [/^Unresolved blockers on this issue: (\d+)$/, "عدد العوائق غير المحلولة لهذا البند: {0}"],
  [/^Unknown type "(.*)"$/, "نوع غير معروف «{0}»"], [/^Unknown assignee "(.*)"$/, "مكلَّف غير معروف «{0}»"], [/^Unknown parent "(.*)"$/, "بند أب غير معروف «{0}»"], [/^Several people are called "(.*)"\. Use the email address$/, "أكثر من شخص يحمل الاسم «{0}». استخدم البريد الإلكتروني"],
  [/^Columns not imported: (.+) \(new issues start in the first status with a new key\)$/, "أعمدة لم تُستورد: {0} (تبدأ البنود الجديدة بالحالة الأولى وبمفتاح جديد)"], [/^Columns not imported: (.+)$/, "أعمدة لم تُستورد: {0}"], [/^The file is not valid CSV: (.+)$/, "الملف ليس CSV صالحًا: {0}"], [/^The file has (\d+) rows\. Import at most (\d+) at a time\.$/, "يحتوي الملف على {0} صفًا. استورد {1} على الأكثر في المرة الواحدة."],
  [/^(.+) approved$/, "اعتُمد {0}"], [/^(.+) rejected$/, "رُفض {0}"],
];
export function translateMessage(lang: Lang, s: string): string {
  if (lang !== "ar") return s;
  for (const [re, ar] of MESSAGES) { const m = re.exec(s); if (m) return fill(ar, m.slice(1).map((x) => translate("ar", x))); }
  return translate("ar", s);
}
const MONTHS: Record<string, string> = { Jan: "يناير", Feb: "فبراير", Mar: "مارس", Apr: "أبريل", May: "مايو", Jun: "يونيو", Jul: "يوليو", Aug: "أغسطس", Sep: "سبتمبر", Oct: "أكتوبر", Nov: "نوفمبر", Dec: "ديسمبر" };
export interface Tr {
  /** A sentence composed by the server, such as a notification title */
  msg: (s: string) => string;
  /** A short label that holds an English month, such as "24 Nov 27" */
  month: (s: string) => string;
  <T>(s: T, ...args: Arg[]): T extends string ? string : T;
  lang: Lang;
  money: (v: unknown, currency?: string, locale?: string, compact?: boolean) => string;
  num: typeof fmt.num; date: (d: Date | string | null | undefined, tz?: string) => string; dateTime: (d: Date | string | null | undefined, tz?: string) => string;
  ago: (d: Date | string) => string; minutes: (m: number | null | undefined) => string;
}
const made = new Map<Lang, Tr>();
export function makeT(lang: Lang): Tr {
  if (!made.has(lang)) made.set(lang, Object.assign((s: unknown, ...args: Arg[]) => (typeof s === "string" ? translate(lang, s, args) : s), {
    lang, num: fmt.num, msg: (s: string) => translateMessage(lang, s),
    month: (s: string) => (lang === "ar" ? s.replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/, (m) => MONTHS[m]) : s),
    money: (v: unknown, c?: string, _l?: string, compact?: boolean) => fmt.money(v, c, lang, compact),
    date: (d: Date | string | null | undefined, tz?: string) => fmt.date(d, tz, lang), dateTime: (d: Date | string | null | undefined, tz?: string) => fmt.dateTime(d, tz, lang),
    ago: (d: Date | string) => fmt.ago(d, lang), minutes: (m: number | null | undefined) => fmt.minutes(m, lang),
  }) as unknown as Tr);
  return made.get(lang)!;
}
export const langFrom = (v: string | undefined): Lang => (v === "ar" ? "ar" : "en");
