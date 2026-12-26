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
    <main className="min-h-screen">
      <div className="mx-auto flex max-w-5xl flex-col gap-12 px-5 py-10 sm:py-16">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-lg font-black text-white shadow-sm">
              M
            </span>
            <div className="leading-tight">
              <div className="text-lg font-bold tracking-tight text-slate-900">Molecule</div>
              <div className="text-xs text-slate-500">{t("Atoms-style app builder")}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex">
              <span className="rounded-full bg-white px-3 py-1 ring-1 ring-slate-200">
                {t("Dynamic Milo + workers")}
              </span>
              <span className="rounded-full bg-white px-3 py-1 ring-1 ring-slate-200">
                {t("Real Postgres")}
              </span>
            </div>
            <LanguageToggle />
          </div>
        </header>

        <section className="relative overflow-hidden rounded-3xl bg-white p-7 shadow-sm ring-1 ring-slate-200 sm:p-10">
          <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-indigo-100 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-32 -left-16 h-64 w-64 rounded-full bg-violet-100 blur-3xl" />
          <div className="relative max-w-2xl">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              {t("Describe it. A Milo agent decides who builds it.")}
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-950 sm:text-5xl">
              {t("Turn an idea into a")}{" "}
              <span className="bg-gradient-to-r from-indigo-600 to-violet-600 bg-clip-text text-transparent">
                {t("working web app")}
              </span>
              .
            </h1>
            <p className="mt-4 max-w-xl text-base leading-7 text-slate-600">
              {t(
                "Molecule creates the app, gives it a real Postgres schema and lets you iterate with version history, rollback and a public link. No login required.",
              )}
            </p>

            <form onSubmit={createApp} className="mt-8">
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-lg shadow-indigo-950/5">
                <textarea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  maxLength={4000}
                  rows={4}
                  placeholder={t("Describe the app you want to build…")}
                  className="w-full resize-none rounded-xl border-0 bg-transparent px-3 py-2 text-[15px] leading-6 text-slate-800 outline-none placeholder:text-slate-400"
                  disabled={busy}
                />
                <div className="flex flex-col gap-3 border-t border-slate-100 px-2 pt-3 sm:flex-row sm:items-center">
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={80}
                    placeholder={t("App name (optional)")}
                    className="w-full rounded-lg px-2 py-1.5 text-sm text-slate-700 outline-none placeholder:text-slate-400 sm:w-52"
                    disabled={busy}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="ml-auto inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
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
                    className="rounded-full bg-slate-50 px-3 py-1.5 text-xs text-slate-600 ring-1 ring-slate-200 transition hover:bg-indigo-50 hover:text-indigo-700 hover:ring-indigo-200 disabled:opacity-60"
                  >
                    {t(example)}
                  </button>
                ))}
              </div>
            </form>
          </div>
        </section>

        <section>
          <div className="mb-4 flex items-end justify-between">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900">{t("Your apps")}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {t("Every app gets its own Postgres schema, versions and public link.")}
              </p>
            </div>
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
                  className="group rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:-translate-y-0.5 hover:shadow-md hover:ring-indigo-300"
                >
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

        <footer className="border-t border-slate-200 pt-5 text-xs text-slate-400">
          {t("Molecule · dynamic Milo + worker agents · Vercel AI SDK · DeepSeek · Postgres")}
        </footer>
      </div>
    </main>
  );
}
