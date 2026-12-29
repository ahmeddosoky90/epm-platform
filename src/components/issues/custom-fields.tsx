"use client";
import { useT } from "@/components/i18n";
export type FieldDef = { key: string; name: string; fieldType: string; options: string[]; issueTypeIds: string[]; required: boolean };
/** Fields that apply to an issue type (all types when none are selected). */
export const fieldsFor = (defs: FieldDef[], typeId: string | undefined) => defs.filter((f) => !f.issueTypeIds.length || (!!typeId && f.issueTypeIds.includes(typeId)));

/** One input for any custom field. Text and numbers are reported on blur, choices at once. */
export function CustomFieldInput({ id, f, value, onChange, members, disabled, required, live }: { id: string; f: FieldDef; value: unknown; onChange: (v: unknown) => void; members: { id: string; name: string }[]; disabled?: boolean; required?: boolean; live?: boolean }) {
  const tr = useT();
  const base = { id, className: "input !h-8", disabled, required: required && f.required };
  switch (f.fieldType) {
    case "CHECKBOX": return <input id={id} type="checkbox" disabled={disabled} checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case "SELECT": return <select {...base} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value || null)}><option value="">—</option>{f.options.map((o) => <option value={o} key={o}>{tr(o)}</option>)}</select>;
    case "USER": return <select {...base} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value || null)}><option value="">—</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>;
    case "MULTISELECT": { const arr = Array.isArray(value) ? (value as string[]) : []; return <div id={id} role="group" aria-label={f.name} className="flex flex-wrap gap-1.5">{f.options.map((o) => <label key={o} className="chip bg-black/5 dark:bg-white/10 cursor-pointer"><input type="checkbox" className="me-1" disabled={disabled} checked={arr.includes(o)} onChange={(e) => onChange(e.target.checked ? [...arr, o] : arr.filter((x) => x !== o))} />{o}</label>)}</div>; }
    default: {
      const numeric = ["NUMBER", "CURRENCY", "PERCENT"].includes(f.fieldType);
      const type = numeric ? "number" : f.fieldType === "DATE" ? "date" : f.fieldType === "URL" ? "url" : "text";
      const send = (v: string) => onChange(v === "" ? null : numeric ? Number(v) : v);
      const extra = f.fieldType === "PERCENT" ? { min: 0, max: 100 } : {};
      return live ? <input {...base} {...extra} type={type} step="any" value={value == null ? "" : String(value)} onChange={(e) => send(e.target.value)} />
        : <input {...base} {...extra} type={type} step="any" key={String(value ?? "")} defaultValue={value == null ? "" : String(value)} onBlur={(e) => { if (e.target.value !== (value == null ? "" : String(value))) send(e.target.value); }} />;
    }
  }
}
