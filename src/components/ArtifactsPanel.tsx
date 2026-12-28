"use client";

import { useEffect, useMemo, useState } from "react";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import type { WorkflowRun } from "@/lib/types";

type RunArtifact = {
  id: string;
  kind: string;
  title: string | null;
  content: string;
  createdAt: string;
  runId: string;
  taskId: string | null;
  roleTitle: string;
  runNumber: number;
};

/** Legacy artifacts may predate agent-provided titles; derive one from the first markdown heading. */
function headingTitle(content: string): string | null {
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#")) return line.replace(/^#+\s*/, "").slice(0, 80) || null;
    // Only treat an early short line as a fallback title; otherwise give up.
    return line.length <= 60 ? line.slice(0, 80) : null;
  }
  return null;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

export default function ArtifactsPanel({ projectId }: { projectId: string }) {
  const { t } = useLanguage();
  const [artifacts, setArtifacts] = useState<RunArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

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
              kind: artifact.kind,
              title: artifact.title ?? null,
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

  const grouped = useMemo(() => artifacts, [artifacts]);
  const allExpanded = grouped.length > 0 && grouped.every((artifact) => expanded.has(artifact.id));

  function toggleArtifact(id: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
  if (grouped.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
        <div className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-xl">🗂</div>
        <div className="text-sm font-semibold text-slate-700">{t("No artifacts yet")}</div>
        <p className="max-w-xs text-xs leading-5 text-slate-400">
          {t("Artifacts are registered by the agent that produces them; the platform does not predefine artifact types.")}
        </p>
      </div>
    );
  }

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto bg-slate-50/60 p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className="text-xs font-bold text-slate-700">{t("Agent-registered artifacts")}</span>
        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-600 ring-1 ring-indigo-100">
          {grouped.length}
        </span>
        <span className="hidden text-[10px] text-slate-400 sm:inline">
          {t("Artifacts are registered by the agent that produces them")}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setExpanded(new Set(grouped.map((artifact) => artifact.id)))}
            disabled={allExpanded}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-default disabled:opacity-40"
          >
            {t("Expand all")}
          </button>
          <button
            type="button"
            onClick={() => setExpanded(new Set())}
            disabled={expanded.size === 0}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-default disabled:opacity-40"
          >
            {t("Collapse all")}
          </button>
        </div>
      </div>
      <div className="space-y-3">
        {grouped.map((artifact) => {
          const open = expanded.has(artifact.id);
          return (
            <article
              key={artifact.id}
              className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
                open ? "border-indigo-200" : "border-slate-200"
              }`}
            >
              <button
                type="button"
                onClick={() => toggleArtifact(artifact.id)}
                aria-expanded={open}
                title={artifact.kind}
                className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left transition hover:bg-slate-50"
              >
                <span
                  className={`grid h-4 w-4 shrink-0 place-items-center text-slate-400 transition-transform ${
                    open ? "rotate-90" : ""
                  }`}
                >
                  <svg viewBox="0 0 24 24" aria-hidden className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </span>
                <span className="min-w-0 truncate text-xs font-semibold text-slate-800">
                  {artifact.title || headingTitle(artifact.content) || t("Untitled artifact")}
                </span>
                <span className="text-[10px] text-slate-400">{artifact.roleTitle}</span>
                <span className="text-[10px] text-slate-400">Run #{artifact.runNumber}</span>
                <span className="ml-auto flex items-center gap-2 text-[10px] text-slate-400">
                  <span>
                    {artifact.content.length} {t("chars")}
                  </span>
                  <span>{formatTime(artifact.createdAt)}</span>
                  <span className="font-semibold text-indigo-600">{open ? t("Collapse") : t("Expand")}</span>
                </span>
              </button>
              {open ? (
                <div className="scrollbar-thin max-h-[460px] overflow-y-auto border-t border-slate-100 px-4 py-3 text-[12px] leading-6 text-slate-700">
                  <MarkdownLite text={artifact.content} />
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
