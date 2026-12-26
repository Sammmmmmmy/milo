import { cookies, headers } from "next/headers";
import { LANGUAGE_COOKIE, normalizeLanguage, type Language } from "./i18n";

export async function getInitialLanguage(): Promise<Language> {
  const cookieStore = await cookies();
  const cookieValue = cookieStore.get(LANGUAGE_COOKIE)?.value;
  if (cookieValue === "zh" || cookieValue === "en") return cookieValue;

  const headerStore = await headers();
  const acceptLanguage = headerStore.get("accept-language") ?? "";
  return /(^|[,;\s])zh([-;,\s]|$)/i.test(acceptLanguage) ? "zh" : "en";
}
