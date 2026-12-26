"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLanguage } from "./LanguageProvider";
import LanguageToggle from "./LanguageToggle";
import { formatDateTime } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";

const EXAMPLES = [
  "A team poll app where people create polls, add options, vote and see results.",
  "A lightweight CRM for tracking leads, notes and next follow-ups.",
  "A personal reading list with ratings and notes, all saved in the database.",
];

export default function HomeClient({ projects }: { projects: ProjectSummary[] }) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createApp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setError(t("Describe the app you want first."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const projectName = name.trim() || cleanPrompt.slice(0, 48);
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: projectName }),
      });
      const payload = (await response.json()) as {
        project?: { id: string };
        error?: string;
      };
      if (!response.ok || !payload.project) {
        throw new Error(payload.error || t("Could not create the app"));
      }
      router.push(
        `/projects/${payload.project.id}?prompt=${encodeURIComponent(cleanPrompt)}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not create the app"));
      setBusy(false);
    }
  }

  return (
    <main className="home-shell relative min-h-screen overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="home-grid absolute inset-0" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6 sm:px-8">
        <header className="flex items-center justify-between gap-3">
          <Link href="/" className="group inline-flex items-center gap-2.5">
            <span className="home-logo">M</span>
            <span className="text-lg font-bold tracking-tight text-slate-950">Molecule</span>
          </Link>
          <LanguageToggle />
        </header>

        <section className="home-hero relative flex flex-1 flex-col items-center pt-16 text-center sm:pt-24">
          <span aria-hidden className="home-accent-rule" />
          <h1 className="max-w-4xl text-[2.05rem] font-extrabold leading-[1.08] tracking-[-0.055em] text-slate-950 sm:text-6xl lg:text-[4.5rem]">
            <span className="block">{t("Turn an idea into a")}</span>
            <span className="block">
              <span className="text-blue-600">{t("working web app")}</span>
              <span className="text-slate-400">.</span>
            </span>
          </h1>

          <p className="mt-6 max-w-3xl text-balance text-base leading-8 text-slate-600 sm:text-[17px]">
            {t(
              "Molecule creates the app, gives it a real Postgres schema and lets you iterate with version history, rollback and a public link.",
            )}
          </p>

          <form onSubmit={createApp} className="relative mt-10 w-full max-w-2xl text-left">
            <div className="home-composer rounded-[20px] border border-slate-200 bg-white p-3 shadow-[0_20px_60px_-30px_rgba(15,23,42,0.22)]">
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                maxLength={4000}
                rows={4}
                placeholder={t("Describe the app you want to build…")}
                className="w-full resize-none rounded-xl border-0 bg-transparent px-3 py-2 text-[15px] leading-7 text-slate-800 outline-none placeholder:text-slate-400"
                disabled={busy}
              />
              <div className="flex flex-col gap-3 border-t border-slate-100 px-2 pt-3 sm:flex-row sm:items-center">
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                  placeholder={t("App name (optional)")}
                  className="w-full rounded-lg bg-transparent px-2 py-1.5 text-sm text-slate-700 outline-none placeholder:text-slate-400 sm:w-52"
                  disabled={busy}
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="home-build-btn ml-auto inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy ? t("Creating…") : t("Build my app")}
                  <span aria-hidden>→</span>
                </button>
              </div>
            </div>

            {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

            <div className="mt-4 flex flex-wrap gap-2">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setPrompt(t(example))}
                  disabled={busy}
                  className="rounded-full border border-slate-200 bg-white/70 px-3 py-1.5 text-[11px] text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-blue-200 hover:bg-blue-50/70 hover:text-blue-700 disabled:opacity-60 sm:text-xs"
                >
                  {t(example)}
                </button>
              ))}
            </div>
          </form>
        </section>

        <section className="mx-auto w-full max-w-5xl pb-10 pt-24">
          <div className="mb-5 flex items-end justify-between">
            <h2 className="text-lg font-bold tracking-tight text-slate-950 sm:text-xl">
              {t("Your apps")}
            </h2>
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400">
              {projects.length === 1
                ? t("1 app")
                : t("{count} apps", { count: projects.length })}
            </span>
          </div>
          {projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center text-sm text-slate-500">
              {t("Nothing built yet. Describe an app above to get started.")}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {projects.map((project) => (
                <Link
                  key={project.id}
                  href={`/projects/${project.id}`}
                  className="home-app-card group relative overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold tracking-tight text-slate-900 group-hover:text-blue-700">
                      {project.name}
                    </h3>
                    <span className="mt-0.5 text-slate-300 transition group-hover:text-blue-600">↗</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium">
                    {project.currentVersionNumber ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                        v{project.currentVersionNumber}
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-400">
                        {t("draft")}
                      </span>
                    )}
                    {project.publishedVersionNumber ? (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
                        {t("published v{n}", { n: project.publishedVersionNumber })}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
                        {t("unpublished")}
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-xs text-slate-400" suppressHydrationWarning>
                    {t("Updated {date}", {
                      date: formatDateTime(project.updatedAt, language),
                    })}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>

        <footer className="border-t border-slate-200/80 py-5 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400">
          {t("Molecule · dynamic Milo + worker agents · Vercel AI SDK · DeepSeek · Postgres")}
        </footer>
      </div>
    </main>
  );
}
