"use client";
import { useT } from "@/components/i18n";
/** Text from a fixed list (a status, a priority, a role) in the reader's language. Works inside server and client components. */
export function T({ children }: { children: string }) { return <>{useT()(children)}</>; }
