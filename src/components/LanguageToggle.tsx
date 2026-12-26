"use client";

import { useLanguage } from "./LanguageProvider";

export default function LanguageToggle({ tone = "light" }: { tone?: "light" | "dark" }) {
  const { language, toggleLanguage, t } = useLanguage();

  return (
    <button
      type="button"
      onClick={toggleLanguage}
      aria-label={t("Switch language")}
      title={t("Switch language")}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
        tone === "dark"
          ? "border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
          : "border-slate-200 bg-white text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
      }`}
    >
      <span aria-hidden className="text-[11px]">
        ◐
      </span>
      {language === "zh" ? "EN" : "中文"}
    </button>
  );
}
