"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { ShieldCheck } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { Avatar } from "@/components/ui/bits";
import { PREF_GROUPS, type NotificationPrefs, type PrefGroup } from "@/lib/notification-prefs";
import { apiFetch, tooLarge } from "@/lib/client";
import { useT } from "@/components/i18n";

export function ProfileForm({ user }: { user: { name: string; jobTitle: string | null; locale: string; email: string } }) {
  const tr = useT();
  const [f, setF] = useState({ name: user.name, jobTitle: user.jobTitle ?? "", locale: user.locale });
  const toast = useToast(); const router = useRouter();
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch("/api/me", { method: "PATCH", json: { ...f, jobTitle: f.jobTitle || null } }); document.cookie = `epm_lang=${f.locale}; path=/; max-age=31536000; samesite=lax`; toast.ok(tr("Profile saved")); router.refresh(); } catch (x) { toast.err(x); } }}>
      <div><label className="block"><span className="label">{tr("Email")}</span><input className="input" value={user.email} disabled /></label></div>
      <div><label className="block"><span className="label">{tr("Name")}</span><input className="input" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label></div>
      <div><label className="block"><span className="label">{tr("Job title")}</span><input className="input" value={f.jobTitle} onChange={(e) => setF({ ...f, jobTitle: e.target.value })} /></label></div>
      <div><label className="block"><span className="label">{tr("Language")}</span><select className="input" value={f.locale} onChange={(e) => setF({ ...f, locale: e.target.value })}><option value="en">{tr("English")}</option><option value="ar">{tr("العربية (right-to-left)")}</option></select></label></div>
      <button className="btn-primary">{tr("Save")}</button>
    </form>
  );
}

export function PasswordForm() {
  const tr = useT();
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const toast = useToast();
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (f.next !== f.confirm) { toast.err(new Error(tr("The new passwords do not match"))); return; }
      try { await apiFetch("/api/auth/password", { method: "PUT", json: { current: f.current, next: f.next } }); toast.ok(tr("Password changed. Other sessions were signed out.")); setF({ current: "", next: "", confirm: "" }); } catch (x) { toast.err(x); }
    }}>
      <div><label className="block"><span className="label">{tr("Current password")}</span><input className="input" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></label></div>
      <div><label className="block"><span className="label">{tr("New password")}</span><input className="input" type="password" autoComplete="new-password" required minLength={10} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></label></div>
      <div><label className="block"><span className="label">{tr("Confirm new password")}</span><input className="input" type="password" autoComplete="new-password" required value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></label></div>
      <p className="text-xs muted">{tr("At least 10 characters with upper and lower case letters, a digit and a symbol.")}</p>
      <button className="btn-primary">{tr("Change password")}</button>
    </form>
  );
}

export function MfaPanel({ enabled }: { enabled: boolean }) {
  const tr = useT();
  const [off, setOff] = useState<{ password: string; code: string } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null); const [code, setCode] = useState("");
  const toast = useToast(); const router = useRouter();
  if (enabled) return (<div className="space-y-3"><p className="text-sm flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#34c759]" />{tr("Two-step verification is on. You will be asked for a 6-digit code from your authenticator app at sign-in.")}</p>
    {!off ? <button className="btn-secondary" onClick={() => setOff({ password: "", code: "" })}>{tr("Turn off")}</button> :
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch("/api/auth/mfa", { method: "DELETE", json: off }); toast.ok(tr("Two-step verification turned off")); setOff(null); router.refresh(); } catch (x) { toast.err(x); } }}>
        <p className="text-xs muted">{tr("Confirm that it is you. Your account will be protected by your password only.")}</p>
        <div><label className="label" htmlFor="mfa-p">{tr("Current password")}</label><input id="mfa-p" className="input" type="password" autoComplete="current-password" required value={off.password} onChange={(e) => setOff({ ...off, password: e.target.value })} /></div>
        <div><label className="label" htmlFor="mfa-c">{tr("6-digit code")}</label><input id="mfa-c" className="input !w-40 tracking-widest" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={off.code} onChange={(e) => setOff({ ...off, code: e.target.value.replace(/\D/g, "") })} /></div>
        <div className="flex gap-2"><button className="btn-danger">{tr("Turn off")}</button><button type="button" className="btn-secondary" onClick={() => setOff(null)}>{tr("Cancel")}</button></div>
      </form>}</div>);
  return (<div className="space-y-3">
    <p className="text-sm">{tr("Protect your account with a time-based code from an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…).")}</p>
    {!setup ? <button className="btn-primary" onClick={async () => { try { const r = await apiFetch<{ secret: string; uri: string }>("/api/auth/mfa", { method: "PUT" }); setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 180 }) }); } catch (x) { toast.err(x); } }}>{tr("Set up")}</button> : (
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch("/api/auth/mfa", { method: "PATCH", json: { code } }); toast.ok(tr("Two-step verification is on")); setSetup(null); router.refresh(); } catch (x) { toast.err(x); } }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} alt={tr("QR code to scan with your authenticator app")} width={180} height={180} className="rounded-lg bg-white p-1" />
        <p className="text-xs muted">{tr("Or enter this key manually: ")}<code className="select-all">{setup.secret}</code></p>
        <div><label className="block"><span className="label">{tr("6-digit code")}</span><input className="input !w-40 tracking-widest" inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label></div>
        <button className="btn-primary">{tr("Verify and turn on")}</button>
      </form>)}
  </div>);
}

export function RevokeSessions({ others }: { others: number }) {
  const tr = useT();
  const toast = useToast(); const router = useRouter();
  return <button className="btn-secondary" disabled={!others} onClick={async () => { try { const r = await apiFetch<{ revoked: number }>("/api/me", { method: "DELETE" }); toast.ok(tr("Signed out {0} other session(s)", r.revoked)); router.refresh(); } catch (x) { toast.err(x); } }}>{tr("Sign out other sessions ({0})", others)}</button>;
}

export function AvatarForm({ name, src }: { name: string; src: string | null }) {
  const tr = useT();
  const toast = useToast(); const router = useRouter(); const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg: string) => { setBusy(true); try { await fn(); toast.ok(msg); router.refresh(); } catch (x) { toast.err(x); } finally { setBusy(false); } };
  return <div className="flex items-center gap-3 mb-4"><Avatar name={name} src={src} size={56} /><div className="flex gap-2 flex-wrap items-center">
    <label className="btn-secondary btn-sm cursor-pointer">{busy ? tr("Uploading…") : tr("Change picture")}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const big = tooLarge(f, 2); if (big) { toast.err(big); return; } const fd = new FormData(); fd.set("file", f); run(() => apiFetch("/api/me/avatar", { method: "POST", body: fd }), tr("Picture saved")); }} /></label>
    {src && <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => run(() => apiFetch("/api/me/avatar", { method: "DELETE" }), tr("Picture removed"))}>{tr("Remove")}</button>}
    <span className="text-xs muted">{tr("PNG, JPG or WebP, up to 2 MB")}</span></div></div>;
}

export function NotificationPreferences({ prefs, emailOn }: { prefs: NotificationPrefs; emailOn: boolean }) {
  const tr = useT();
  const [p, setP] = useState<NotificationPrefs>(prefs ?? {}); const toast = useToast(); const router = useRouter();
  const groups = Object.entries(PREF_GROUPS) as [PrefGroup, { label: string; alwaysInApp?: boolean }][];
  const box = (k: PrefGroup, ch: "app" | "email", label: string, locked?: boolean) => <input type="checkbox" aria-label={label} disabled={locked} checked={locked || p[k]?.[ch] !== false} onChange={(e) => setP({ ...p, [k]: { ...p[k], [ch]: e.target.checked } })} />;
  return <form onSubmit={async (e) => { e.preventDefault(); try { await apiFetch("/api/me", { method: "PATCH", json: { notificationPrefs: p } }); toast.ok(tr("Notification preferences saved")); router.refresh(); } catch (x) { toast.err(x); } }}>
    <table className="table"><thead><tr><th>{tr("Notify me about")}</th><th>{tr("In the app")}</th><th>{tr("By email")}</th></tr></thead>
      <tbody>{groups.map(([k, g]) => <tr key={k}><td>{tr(g.label)}{g.alwaysInApp && <span className="text-xs muted">{tr(" (always in the app)")}</span>}</td><td>{box(k, "app", `${g.label}: in the app`, g.alwaysInApp)}</td><td>{box(k, "email", `${g.label}: by email`)}</td></tr>)}</tbody></table>
    <div className="px-4 py-3 flex items-center gap-3"><button className="btn-primary">{tr("Save preferences")}</button>{!emailOn && <span className="text-xs muted">{tr("Email is not set up on this server yet, so only the app notifications are sent.")}</span>}</div>
  </form>;
}
