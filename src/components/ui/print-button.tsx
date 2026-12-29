"use client";
import { Printer } from "lucide-react";
/** Opens the browser's print window, where the page can be printed or saved as a PDF. The print styles hide the menus. */
export function PrintButton() { return <button className="btn-secondary btn-sm print:hidden" onClick={() => window.print()}><Printer className="h-4 w-4" />Print or save as PDF</button>; }
