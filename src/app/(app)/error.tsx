"use client";
import { useEffect } from "react";
import Link from "next/link";
import { useT } from "@/components/i18n";
import { reportError } from "@/components/shell/error-reporter";
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const tr = useT();
  useEffect(() => reportError(error), [error]);
  const denied = /permission|restricted|not allowed|forbidden|only the/i.test(error.message);
  return (
    <div className="card p-10 text-center max-w-xl mx-auto mt-10">
      <div className="font-semibold">{denied ? tr("You don't have access to this page") : tr("This page could not be loaded")}</div>
      <p className="text-sm muted mt-1">{denied ? tr("Your role does not include the permission this page needs. Ask a workspace administrator if you should have it.") : error.digest ? `${tr("Please try again. If it keeps happening, give your administrator this reference:")} ${error.digest}` : tr("Please try again. The error was reported to your administrator.")}</p>
      <div className="flex justify-center gap-2 mt-4">{!denied && <button className="btn-secondary" onClick={reset}>{tr("Try again")}</button>}<Link className="btn-primary" href="/">{tr("Go home")}</Link></div>
    </div>
  );
}
