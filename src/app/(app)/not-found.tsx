import Link from "next/link";
import { getT } from "@/lib/i18n-server";
export default async function NotFound() {
  const tr = await getT();
  return <div className="card p-10 text-center max-w-xl mx-auto mt-10"><div className="font-semibold">{tr("Not found")}</div><p className="text-sm muted mt-1">{tr("It does not exist, or you do not have access to it.")}</p><Link className="btn-primary mt-4 inline-flex" href="/">{tr("Go home")}</Link></div>;
}
