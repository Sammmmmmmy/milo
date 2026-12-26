"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import {
  LANGUAGE_COOKIE,
  normalizeLanguage,
  translate,
  type Language,
} from "@/lib/i18n";

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  toggleLanguage: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({
  initialLanguage,
  children,
}: {
  initialLanguage: Language;
  children: ReactNode;
}) {
  const [language, setLanguageState] = useState<Language>(initialLanguage);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  }, [language]);

  function setLanguage(next: Language): void {
    const normalized = normalizeLanguage(next);
    setLanguageState(normalized);
    document.cookie = `${LANGUAGE_COOKIE}=${normalized}; path=/; max-age=31536000; samesite=lax`;
  }

  function toggleLanguage(): void {
    setLanguage(language === "zh" ? "en" : "zh");
  }

  const value: LanguageContextValue = {
    language,
    setLanguage,
    toggleLanguage,
    t: (key, vars) => translate(language, key, vars),
  };

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used inside a LanguageProvider");
  }
  return context;
}
