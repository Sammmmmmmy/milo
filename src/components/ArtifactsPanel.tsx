"use client";

import { useEffect, useState } from "react";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import type { WorkflowRun } from "@/lib/types";

type RunArtifact = {
  id: string;
  type: string;
  name: string | null;
  content: string;
  createdAt: string;
  runId: string;
  taskId: string | null;
  roleTitle: string;
  runNumber: number;
};

function headingTitle(content: string): string | null {
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#")) return line.replace(/^#+\s*/, "").slice(0, 80) || null;
    return line.length <= 60 ? line.slice(0, 80) : null;
  }
  return null;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

function artifactName(artifact: RunArtifact): string {
  return artifact.name || headingTitle(artifact.content) || "未命名产物";
}

export default function ArtifactsPanel({ projectId }: { projectId: string }) {
  const { t } = useLanguage();
  const [artifacts, setArtifacts] = useState<RunArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch(`/api/projects/${projectId}/workflow`, { cache: "no-store" });
        if (!response.ok) throw new Error("load failed");
        const payload = (await response.json()) as { runs?: WorkflowRun[] };
        if (cancelled) return;
        const runs = [...(payload.runs ?? [])].reverse();
        const list: RunArtifact[] = [];
        runs.forEach((run, runIndex) => {
          for (const artifact of run.artifacts ?? []) {
            const task = (run.tasks ?? []).find((item) => item.id === artifact.taskId);
            list.push({
              id: artifact.id,
              type: artifact.type,
              name: artifact.name ?? null,
              content: artifact.content,
              createdAt: artifact.createdAt,
              runId: run.id,
              taskId: artifact.taskId,
              roleTitle: task?.roleTitle ?? t("Milo"),
              runNumber: runIndex + 1,
            });
          }
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setArtifacts(list);
        setError(false);
        setSelectedId((previous) => {
          if (previous && list.some((artifact) => artifact.id === previous)) return previous;
          if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
            return list[0]?.id ?? null;
          }
          return null;
        });
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const selected = artifacts.find((artifact) => artifact.id === selectedId) ?? null;

  async function copyArtifact(artifact: RunArtifact) {
    try {
      await navigator.clipboard.writeText(artifact.content);
      setCopiedId(artifact.id);
      window.setTimeout(() => setCopiedId((current) => (current === artifact.id ? null : current)), 1800);
    } catch {
      // Clipboard may be unavailable in some contexts; ignore.
    }
  }

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
        {t("Loading…")}
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-rose-500">
        {t("Could not load workflow")}
      </div>
    );
  }
  if (artifacts.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[#fbfbfd] p-10 text-center">
        <div className="grid h-11 w-11 place-items-center rounded-2xl bg-white text-slate-300 shadow-sm ring-1 ring-slate-200/70">
          <svg viewBox="0 0 24 24" aria-hidden className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
            <path d="M14 3v5h5M9 13h6M9 17h4" />
          </svg>
        </div>
        <div className="text-sm font-semibold text-slate-700">{t("No artifacts yet")}</div>
        <p className="max-w-xs text-xs leading-5 text-slate-400">
          {t("Artifacts are registered by the agent that produces them: type is the file type (e.g. markdown) and name is the artifact name.")}
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 bg-white">
      {/* Directory */}
      <aside
        className={`${
          selected ? "hidden lg:flex" : "flex"
        } w-full shrink-0 flex-col border-r border-slate-200/70 bg-[#fbfbfd] lg:w-[336px]`}
      >
        <div className="px-5 pb-3 pt-5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
              {t("Agent-registered artifacts")}
            </h2>
            <span className="text-xs tabular-nums text-slate-400">{artifacts.length}</span>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-slate-400">
            {t("type (file) + name, registered by the producing agent")}
          </p>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
          {artifacts.map((artifact) => {
            const active = artifact.id === selectedId;
            return (
              <button
                key={artifact.id}
                type="button"
                onClick={() => setSelectedId(artifact.id)}
                aria-current={active ? "true" : undefined}
                className={`group relative mb-0.5 flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition ${
                  active
                    ? "bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)] ring-1 ring-slate-200/80"
                    : "hover:bg-white/70"
                }`}
              >
                {active ? (
                  <span className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-indigo-500" />
                ) : null}
                <span
                  className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg transition ${
                    active ? "bg-indigo-50 text-indigo-600" : "bg-slate-100/80 text-slate-400 group-hover:text-slate-500"
                  }`}
                >
                  <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                    <path d="M14 3v5h5" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold leading-5 text-slate-800">
                    {artifactName(artifact)}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-slate-400">
                    <span className="font-mono text-[9.5px] text-slate-400">{artifact.type}</span>
                    <span className="text-slate-300">·</span>
                    <span className="truncate">{artifact.roleTitle}</span>
                    <span className="text-slate-300">·</span>
                    <span className="shrink-0">Run #{artifact.runNumber}</span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Reading pane */}
      <section className={`${selected ? "flex" : "hidden lg:flex"} min-w-0 flex-1 flex-col bg-white`}>
        {selected ? (
          <>
            <header className="border-b border-slate-100 px-5 pb-5 pt-4 lg:px-10 lg:pt-7">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="mr-1 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 lg:hidden"
                >
                  <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                  {t("Artifacts")}
                </button>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9.5px] lowercase tracking-wide text-slate-500">
                  {selected.type}
                </span>
                <span className="text-[11px] text-slate-400">{selected.roleTitle}</span>
                <span className="text-slate-300">·</span>
                <span className="text-[11px] text-slate-400">Run #{selected.runNumber}</span>
                <span className="text-slate-300">·</span>
                <span className="hidden text-[11px] text-slate-400 sm:inline">{formatTime(selected.createdAt)}</span>
                <span className="text-slate-300">·</span>
                <span className="text-[11px] tabular-nums text-slate-400">
                  {selected.content.length} {t("chars")}
                </span>
                <button
                  type="button"
                  onClick={() => void copyArtifact(selected)}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-indigo-200 hover:text-indigo-600"
                >
                  {copiedId === selected.id ? (
                    <>
                      <svg viewBox="0 0 24 24" aria-hidden className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <path d="m5 12 5 5L20 7" />
                      </svg>
                      {t("Copied")}
                    </>
                  ) : (
                    <>
                      <svg viewBox="0 0 24 24" aria-hidden className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="9" y="9" width="11" height="11" rx="2" />
                        <path d="M5 15V5a2 2 0 0 1 2-2h10" />
                      </svg>
                      {t("Copy")}
                    </>
                  )}
                </button>
              </div>
              <h1 className="mt-3 text-[19px] font-semibold leading-7 tracking-tight text-slate-900 lg:text-[21px]">
                {artifactName(selected)}
              </h1>
            </header>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-6 lg:px-10 lg:py-8">
              <article className="mx-auto max-w-[720px] text-[13px] leading-7 text-slate-700">
                {selected.type === "markdown" ? (
                  <MarkdownLite text={selected.content} />
                ) : (
                  <pre className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 font-mono text-[11.5px] leading-6 text-slate-700">
                    {selected.content}
                  </pre>
                )}
              </article>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-slate-50 text-slate-300 ring-1 ring-slate-200/70">
              <svg viewBox="0 0 24 24" aria-hidden className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                <path d="M14 3v5h5" />
              </svg>
            </div>
            <div className="text-sm font-semibold text-slate-700">{t("Select an artifact")}</div>
            <p className="max-w-xs text-xs leading-5 text-slate-400">
              {t("Pick an artifact from the left to read its content.")}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
