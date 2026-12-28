"use client";

import { useEffect, useMemo, useState } from "react";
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

const TYPE_LABEL: Record<string, string> = {
  markdown: "markdown",
  json: "json",
  text: "text",
  code: "code",
  html: "html",
  csv: "csv",
};

/** Legacy artifacts may predate agent-provided names; derive one from the first markdown heading. */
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
        <div className="grid h-11 w-11 place-items-center rounded-2xl bg-slate-100 text-slate-400">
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
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto bg-[#fafbfc]">
      <div className="mx-auto w-full max-w-5xl px-6 py-5">
        <div className="mb-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">
            {t("Agent-registered artifacts")}
          </h2>
          <span className="text-xs tabular-nums text-slate-400">{grouped.length}</span>
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            {t("type (file) + name, registered by the producing agent")}
          </span>
          <div className="ml-auto flex items-center gap-4 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setExpanded(new Set(grouped.map((artifact) => artifact.id)))}
              disabled={allExpanded}
              className="text-slate-500 transition hover:text-indigo-600 disabled:cursor-default disabled:opacity-35"
            >
              {t("Expand all")}
            </button>
            <button
              type="button"
              onClick={() => setExpanded(new Set())}
              disabled={expanded.size === 0}
              className="text-slate-500 transition hover:text-indigo-600 disabled:cursor-default disabled:opacity-35"
            >
              {t("Collapse all")}
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {grouped.map((artifact, index) => {
            const open = expanded.has(artifact.id);
            return (
              <div key={artifact.id} className={index === 0 ? "" : "border-t border-slate-100"}>
                <button
                  type="button"
                  onClick={() => toggleArtifact(artifact.id)}
                  aria-expanded={open}
                  title={`type: ${artifact.type}`}
                  className="group flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50/70"
                >
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden
                    className={`h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform duration-150 group-hover:text-slate-500 ${
                      open ? "rotate-90" : ""
                    }`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span
                      title={`type: ${artifact.type}`}
                      className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-medium lowercase tracking-wide text-slate-500"
                    >
                      {TYPE_LABEL[artifact.type] ?? artifact.type}
                    </span>
                    <span className="min-w-0 truncate text-[13px] font-semibold text-slate-900">
                      {artifact.name || headingTitle(artifact.content) || t("Untitled artifact")}
                    </span>
                    <span className="text-[11px] text-slate-400">{artifact.roleTitle}</span>
                    <span className="text-[11px] text-slate-300">·</span>
                    <span className="text-[11px] text-slate-400">Run #{artifact.runNumber}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3 text-[11px] tabular-nums text-slate-400">
                    <span className="hidden sm:inline">{artifact.content.length} {t("chars")}</span>
                    <span className="hidden md:inline">{formatTime(artifact.createdAt)}</span>
                  </span>
                </button>
                {open ? (
                  <div className="scrollbar-thin max-h-[460px] overflow-y-auto border-t border-slate-100 bg-slate-50/40 px-5 py-4 text-[12px] leading-6 text-slate-700">
                    {artifact.type === "markdown" ? (
                      <MarkdownLite text={artifact.content} />
                    ) : (
                      <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-slate-700">
                        {artifact.content}
                      </pre>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
