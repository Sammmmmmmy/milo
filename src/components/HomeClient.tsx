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
        <div className="home-glow home-glow-a" />
        <div className="home-glow home-glow-b" />
        <div className="home-glow home-glow-c" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6 sm:px-8">
        <header className="flex items-center justify-between gap-3">
          <Link href="/" className="group inline-flex items-center gap-3">
            <span className="home-logo">M</span>
            <span className="text-xl font-bold tracking-tight text-slate-900">Molecule</span>
          </Link>
          <LanguageToggle />
        </header>

        <section className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[1.04fr_0.96fr] lg:gap-6 lg:py-14">
          <div className="relative">
            <h1 className="max-w-2xl text-[2.55rem] font-bold leading-[1.08] tracking-[-0.045em] text-slate-950 sm:text-6xl">
              {t("Turn an idea into a")}{" "}
              <span className="home-headline-grad">{t("working web app")}</span>
              <span className="text-indigo-400">.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-8 text-slate-600">
              {t(
                "Molecule creates the app, gives it a real Postgres schema and lets you iterate with version history, rollback and a public link.",
              )}
            </p>

            <form onSubmit={createApp} className="relative mt-8 max-w-2xl">
              <div
                aria-hidden
                className="pointer-events-none absolute -inset-3 -z-10 rounded-[30px] bg-indigo-300/20 blur-2xl"
              />
              <div className="home-composer rounded-[24px] bg-gradient-to-br from-indigo-400/45 via-violet-300/25 to-sky-300/35 p-px shadow-[0_24px_70px_-28px_rgba(79,70,229,0.45)]">
                <div className="rounded-[23px] bg-white/95 p-3 backdrop-blur-xl">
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
              </div>

              {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

              <div className="mt-4 flex flex-wrap gap-2">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setPrompt(t(example))}
                    disabled={busy}
                    className="rounded-full border border-slate-200 bg-white/70 px-3 py-1.5 text-[11px] text-slate-600 shadow-sm shadow-slate-900/[0.02] backdrop-blur-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-60 sm:text-xs"
                  >
                    {t(example)}
                  </button>
                ))}
              </div>
            </form>
          </div>

          <div aria-hidden className="home-3d hidden items-center justify-center lg:flex">
            <div className="home-scene">
              <div className="molecule">
                <div className="orbit orbit-a">
                  <span className="orb orb-a" />
                </div>
                <div className="orbit orbit-b">
                  <span className="orb orb-b" />
                </div>
                <div className="orbit orbit-c">
                  <span className="orb orb-c" />
                </div>
                <div className="nucleus">
                  <span className="nucleus-mark">M</span>
                  <span className="nucleus-name">Milo</span>
                </div>
              </div>

              <div className="float-card float-version">
                <span className="float-icon">▤</span>
                <span className="flex flex-col leading-tight">
                  <span className="text-[8px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    Version
                  </span>
                  <span className="text-base font-black text-slate-900">v8</span>
                </span>
              </div>
              <div className="float-card float-db">
                <span className="float-icon">
                  <svg
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    aria-hidden
                    className="h-3.5 w-3.5"
                  >
                    <ellipse cx="8" cy="3.4" rx="4.6" ry="1.9" />
                    <path d="M3.4 3.4v4.4c0 1 2.1 1.9 4.6 1.9s4.6-.9 4.6-1.9V3.4" />
                    <path d="M3.4 7.8v4.4c0 1 2.1 1.9 4.6 1.9s4.6-.9 4.6-1.9V7.8" />
                  </svg>
                </span>
                <span className="text-[11px] font-semibold text-slate-600">Postgres</span>
              </div>
            </div>
          </div>
        </section>

        <section className="pb-8">
          <div className="mb-5 flex items-end justify-between">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">{t("Your apps")}</h2>
            <span className="text-xs text-slate-400">
              {projects.length === 1
                ? t("1 app")
                : t("{count} apps", { count: projects.length })}
            </span>
          </div>
          {projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-10 text-center text-sm text-slate-500">
              {t("Nothing built yet. Describe an app above to get started.")}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {projects.map((project) => (
                <Link
                  key={project.id}
                  href={`/projects/${project.id}`}
                  className="home-app-card group relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white/85 p-5 shadow-sm shadow-slate-900/[0.03] backdrop-blur-sm transition"
                >
                  <div
                    aria-hidden
                    className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-400/70 to-transparent opacity-0 transition group-hover:opacity-100"
                  />
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold text-slate-900 group-hover:text-indigo-700">
                      {project.name}
                    </h3>
                    <span className="mt-0.5 text-slate-300 transition group-hover:text-indigo-500">↗</span>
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

        <footer className="border-t border-slate-200/80 py-5 text-xs text-slate-400">
          {t("Molecule · dynamic Milo + worker agents · Vercel AI SDK · DeepSeek · Postgres")}
        </footer>
      </div>
    </main>
  );
}
