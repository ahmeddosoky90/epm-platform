import Link from "next/link";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getT } from "@/lib/i18n-server";
export default async function Denied({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const tr = await getT();
  const need = (await searchParams).need as keyof typeof PERMISSIONS | undefined;
  return <div className="card p-10 text-center max-w-xl mx-auto mt-10"><div className="font-semibold">{tr("You don't have access to this page")}</div>
    <p className="text-sm muted mt-1">{tr("{0} Ask a workspace administrator if you should have it.", need && PERMISSIONS[need] ? tr("It needs the “{0}” permission, which your role does not include.", PERMISSIONS[need]) : tr("Your role does not include the permission this page needs."))}</p>
    <Link className="btn-primary mt-4 inline-flex" href="/">{tr("Go home")}</Link></div>;
}
