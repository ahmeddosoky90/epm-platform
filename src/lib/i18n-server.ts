import { cookies } from "next/headers";
import { langFrom, makeT } from "./i18n";
/** The translator for server components. */
export async function getT() { return makeT(langFrom((await cookies()).get("epm_lang")?.value)); }
/** A page title in the reader's language: export const generateMetadata = pageTitle("Projects"). */
export const pageTitle = (s: string) => async () => ({ title: (await getT())(s) });
