"use client";
import { Printer } from "lucide-react";
import { useT } from "@/components/i18n";
/** Opens the browser's print window, where the page can be printed or saved as a PDF. The print styles hide the menus. */
export function PrintButton() { const tr = useT(); return <button className="btn-secondary btn-sm print:hidden" onClick={() => window.print()}><Printer className="h-4 w-4" />{tr("Print or save as PDF")}</button>; }
