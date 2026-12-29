"use client";
import { createContext, useContext, type ReactNode } from "react";
import { makeT, type Lang } from "@/lib/i18n";
const LangContext = createContext<Lang>("en");
export function LangProvider({ lang, children }: { lang: Lang; children: ReactNode }) { return <LangContext.Provider value={lang}>{children}</LangContext.Provider>; }
/** The translator for client components. */
export const useT = () => makeT(useContext(LangContext));
