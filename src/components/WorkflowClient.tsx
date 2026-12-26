"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import LanguageToggle from "./LanguageToggle";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import { formatDateTime } from "@/lib/i18n";
import type { AgentEvent, AgentTask, WorkflowRun } from "@/lib/types";

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getTokens(usage: unknown): number | null {
  const record = asRecord(usage);
  if (typeof record.totalTokens === "number") return record.totalTokens;
  const raw = asRecord(record.raw);
  if (typeof raw.total_tokens === "number") return raw.total_tokens;
  return null;
}

function durationSeconds(start: string, end: string | null): number | null {
  if (!end) return null;
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.max(0, (endMs - startMs) / 1000);
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return `${minutes}m ${remainder}s`;
}

function formatShortDateTime(value: string, language: "en" | "zh"): string {
  try {
    return new Date(value).toLocaleString(language === "zh" ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function taskTools(taskId: string, events: AgentEvent[]): string[] {
  return Array.from(
    new Set(
      events
        .filter((event) => event.type === "worker_tool" && event.taskId === taskId)
        .map((event) => asString(event.payload.toolName))
        .filter(Boolean),
    ),
  );
}

function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "W";
  return Array.from(trimmed).slice(0, 2).join("");
}

const WORKER_ACCENTS = [
  "from-indigo-500 to-violet-500",
  "from-emerald-500 to-teal-500",
  "from-amber-500 to-orange-500",
];

function statusTone(status: string): { dot: string; badge: string } {
  if (status === "succeeded") {
    return { dot: "bg-emerald-500", badge: "bg-emerald-50 text-emerald-700" };
  }
  if (status === "failed") {
    return { dot: "bg-red-500", badge: "bg-red-50 text-red-700" };
  }
  if (status === "running") {
    return { dot: "bg-indigo-500", badge: "bg-indigo-50 text-indigo-700" };
  }
  return { dot: "bg-slate-400", badge: "bg-slate-100 text-slate-600" };
}

function eventDotClass(event: AgentEvent): string {
  switch (event.type) {
    case "lead_tool":
      return "bg-indigo-400";
    case "worker_started":
      return "bg-indigo-500";
    case "worker_tool":
      return "bg-sky-500";
    case "schema_committed":
      return "bg-violet-500";
    case "version_created":
      return "bg-emerald-500";
    case "artifact_saved":
      return "bg-amber-500";
    case "worker_finished":
      return event.payload.ok === true ? "bg-emerald-500" : "bg-red-500";
    case "run_failed":
      return "bg-red-500";
    case "assistant_message":
      return "bg-indigo-500";
    case "run_finished":
      return "bg-slate-400";
    default:
      return "bg-slate-300";
  }
}

export default function WorkflowClient({
  projectId,
  projectName,
  initialRuns,
}: {
  projectId: string;
  projectName: string;
  initialRuns: WorkflowRun[];
}) {
  const { language, t } = useLanguage();
  const [runs, setRuns] = useState<WorkflowRun[]>(initialRuns);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    // Prefer the most recent run that actually assembled a team; fall back to
    // the latest run (e.g. a Lead-only Q&A) when no workers were spawned.
    initialRuns.find((run) => run.tasks.length > 0)?.id ?? initialRuns[0]?.id ?? null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  async function refresh(): Promise<void> {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/workflow`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("refresh failed");
      const payload = (await response.json()) as { runs?: WorkflowRun[] };
      if (Array.isArray(payload.runs)) setRuns(payload.runs);
    } catch {
      setRefreshError(t("Could not refresh workflow"));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const response = await fetch(`/api/projects/${projectId}/workflow`, {
            cache: "no-store",
          });
          if (!response.ok) return;
          const payload = (await response.json()) as { runs?: WorkflowRun[] };
          if (!cancelled && Array.isArray(payload.runs)) setRuns(payload.runs);
        } catch {
          // Keep the last successful snapshot.
        }
      })();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [projectId]);

  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? runs[0] ?? null;
  const selectedIndex = selectedRun
    ? runs.findIndex((run) => run.id === selectedRun.id)
    : -1;
  const selectedRunNumber = selectedIndex >= 0 ? runs.length - selectedIndex : null;
  const anyRunning = runs.some((run) => run.status === "running");

  const tasks = selectedRun?.tasks ?? [];
  const events = selectedRun?.events ?? [];
  const artifacts = selectedRun?.artifacts ?? [];
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const workerCount = tasks.length;
  const workerCountLabel =
    workerCount === 1
      ? t("1 worker")
      : workerCount === 0
        ? t("Direct")
        : t("{count} workers", { count: workerCount });
  const leadTools = Array.from(
    new Set(
      events
        .filter((event) => event.type === "lead_tool")
        .map((event) => asString(event.payload.toolName))
        .filter(Boolean),
    ),
  );
  const timeline = events.filter(
    (event) => event.type !== "lead_step" && event.type !== "worker_step",
  );
  const finalReplyEvent = [...events]
    .reverse()
    .find((event) => event.type === "assistant_message");
  const finalReply = finalReplyEvent ? asString(finalReplyEvent.payload.content) : "";
  const tokens = selectedRun ? getTokens(selectedRun.usage) : null;
  const runDuration = selectedRun
    ? durationSeconds(selectedRun.startedAt, selectedRun.finishedAt)
    : null;

  function statusLabel(status: string): string {
    if (status === "succeeded") return t("Succeeded");
    if (status === "failed") return t("Failed");
    if (status === "running") return t("Running");
    return status;
  }

  function StatusBadge({ status }: { status: string }) {
    const tone = statusTone(status);
    return (
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold ${tone.badge}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${tone.dot} ${
            status === "running" ? "animate-pulse" : ""
          }`}
        />
        {statusLabel(status)}
      </span>
    );
  }

  function eventLabel(event: AgentEvent): string {
    switch (event.type) {
      case "run_started":
        return t("Run started");
      case "lead_tool":
        return `${t("Lead →")} ${t(asString(event.payload.toolName))}`;
      case "worker_started":
        return `${t("Spawned worker")} · ${asString(event.payload.roleTitle) || t("Worker")}`;
      case "worker_tool": {
        const task = event.taskId ? tasksById.get(event.taskId) : undefined;
        return `${task?.roleTitle || t("Worker")} → ${t(asString(event.payload.toolName))}`;
      }
      case "schema_committed":
        return t("Schema committed · revision {rev} · {count} tables", {
          rev: String(event.payload.schemaRevision ?? "?"),
          count: String(event.payload.tableCount ?? "?"),
        });
      case "artifact_saved":
        return `${t("Artifact saved")} · ${t(asString(event.payload.kind))}`;
      case "version_created":
        return t("Version v{n} created", {
          n: String(event.payload.versionNumber ?? "?"),
        });
      case "worker_finished":
        return `${t(
          event.payload.ok === true ? "Worker finished" : "Worker needs attention",
        )} · ${asString(event.payload.roleTitle) || t("Worker")}`;
      case "run_failed":
        return t("Run failed");
      case "assistant_message":
        return t("Lead replied");
      case "run_finished":
        return t("Run finished");
      default:
        return event.type;
    }
  }

  function eventDetail(event: AgentEvent): string {
    if (event.type === "run_failed") return asString(event.payload.error);
    if (event.type === "version_created") return asString(event.payload.summary);
    if (event.type === "worker_started") {
      return Array.isArray(event.payload.capabilities)
        ? event.payload.capabilities.map(String).map((capability) => t(capability)).join(" · ")
        : "";
    }
    if (event.type === "worker_finished") return asString(event.payload.error);
    return "";
  }

  function eventOffset(event: AgentEvent): string {
    if (!selectedRun) return "";
    const start = new Date(selectedRun.startedAt).getTime();
    const at = new Date(event.createdAt).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(at)) return "";
    return `+${Math.max(0, (at - start) / 1000).toFixed(1)}s`;
  }

  const artifactKinds = Array.from(
    new Set(artifacts.map((artifact) => artifact.kind)),
  );
  const hasOutputs = Boolean(
    selectedRun?.version || selectedRun?.schemaRevision != null || artifacts.length,
  );
  const gridClass =
    workerCount >= 3
      ? "md:grid-cols-3"
      : workerCount === 2
        ? "md:grid-cols-2"
        : "md:grid-cols-1 md:mx-auto md:max-w-md";

  return (
    <div className="min-h-screen bg-[#f5f6fb]">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-indigo-600 text-sm font-black text-white">
              M
            </span>
            <span className="text-sm font-bold tracking-tight text-slate-900">Molecule</span>
          </Link>
          <span className="hidden h-5 w-px bg-slate-200 sm:block" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-slate-800">{projectName}</div>
            <div className="text-[10px] text-slate-400">{t("Dynamic workflow")}</div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Link
              href={`/projects/${projectId}`}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
            >
              ← {t("Builder")}
            </Link>
            <LanguageToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 sm:py-9">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-indigo-600">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              {t("Lead / worker activity")}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              {t("Dynamic workflow")}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-slate-500">
              {t("Worker roles are generated by the Lead at runtime for each run.")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {anyRunning ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1.5 text-[11px] font-semibold text-indigo-700">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
                {t("Live")}
              </span>
            ) : null}
            <span className="rounded-full bg-white px-3 py-1.5 text-[11px] text-slate-500 ring-1 ring-slate-200">
              {runs.length === 1 ? t("1 run") : t("{count} runs", { count: runs.length })}
            </span>
          </div>
        </div>

        {refreshError ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {refreshError}
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
          <aside className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7.5rem)] lg:self-start lg:overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">{t("Runs")}</h2>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={refreshing}
                className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {refreshing ? t("Refreshing…") : t("Refresh")}
              </button>
            </div>

            {runs.length === 0 ? (
              <p className="mt-3 text-xs leading-5 text-slate-400">
                {t("No runs yet. Start a chat in the builder.")}
              </p>
            ) : (
              <div className="mt-3 flex flex-col gap-2">
                {runs.map((run, index) => {
                  const selected = run.id === selectedRun?.id;
                  const tone = statusTone(run.status);
                  const runNumber = runs.length - index;
                  const prompt =
                    run.prompt?.content?.trim() ||
                    (run.prompt?.images.length ? t("Image only") : "");
                  const runTokens = getTokens(run.usage);
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setSelectedRunId(run.id)}
                      aria-pressed={selected}
                      className={`rounded-2xl border p-3 text-left transition ${
                        selected
                          ? "border-indigo-300 bg-indigo-50/70 shadow-sm"
                          : "border-slate-200 bg-white hover:border-indigo-200 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${tone.dot} ${
                            run.status === "running" ? "animate-pulse" : ""
                          }`}
                        />
                        <span className="text-[11px] font-bold text-slate-800">
                          {t("Run #{n}", { n: runNumber })}
                        </span>
                        <span className="ml-auto text-[9px] text-slate-400">
                          <time dateTime={run.startedAt} suppressHydrationWarning>
                            {formatShortDateTime(run.startedAt, language)}
                          </time>
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-5 text-slate-600">
                        {prompt || "—"}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[9px] text-slate-400">
                        <span>
                          {run.tasks.length === 1
                            ? t("1 worker")
                            : run.tasks.length === 0
                              ? t("Direct")
                              : t("{count} workers", { count: run.tasks.length })}
                        </span>
                        {run.version ? <span>· v{run.version.number}</span> : null}
                        {runTokens != null ? (
                          <span>· {runTokens.toLocaleString()} tokens</span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          <div className="min-w-0">
            {selectedRun ? (
              <>
                <section className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                        {t("Run #{n}", { n: selectedRunNumber ?? "?" })}
                      </div>
                      <p className="mt-2 max-w-3xl whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">
                        {selectedRun.prompt?.content?.trim() ||
                          (selectedRun.prompt?.images.length
                            ? t("Image only")
                            : "—")}
                      </p>
                      {selectedRun.prompt?.images.length ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {selectedRun.prompt.images.map((image, index) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={`${selectedRun.id}-prompt-${index}`}
                              src={image.dataUrl}
                              alt={image.name}
                              title={image.name}
                              className="max-h-24 max-w-[180px] rounded-lg border border-slate-200 object-contain"
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <StatusBadge status={selectedRun.status} />
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                    <span>
                      {t("Started")}:{" "}
                      <time dateTime={selectedRun.startedAt} suppressHydrationWarning>
                        {formatDateTime(selectedRun.startedAt, language)}
                      </time>
                    </span>
                    <span>
                      {t("Duration")}:{" "}
                      {runDuration != null ? formatDuration(runDuration) : t("Running")}
                    </span>
                    {tokens != null ? (
                      <span>
                        {t("Tokens")}: {tokens.toLocaleString()}
                      </span>
                    ) : null}
                    <span>{workerCountLabel}</span>
                    {selectedRun.version ? (
                      <span>{t("Version v{n}", { n: selectedRun.version.number })}</span>
                    ) : null}
                    {selectedRun.schemaRevision != null ? (
                      <span>
                        {t("Schema revision {n}", { n: selectedRun.schemaRevision })}
                      </span>
                    ) : null}
                  </div>

                  {selectedRun.error ? (
                    <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700">
                      <span className="font-semibold">{t("Error")}: </span>
                      {selectedRun.error}
                    </div>
                  ) : null}
                  {selectedRun.status === "running" ? (
                    <div className="mt-3 flex items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-[11px] text-indigo-700">
                      <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
                      {t("Run is still in progress. This page refreshes automatically.")}
                    </div>
                  ) : null}
                </section>

                <section className="mt-5 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">{t("Dynamic team")}</h2>
                      <p className="mt-1 text-xs leading-5 text-slate-400">
                        {t("Worker roles are generated by the Lead at runtime for each run.")}
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                      {workerCountLabel}
                    </span>
                  </div>

                  <div className="mt-5">
                    <div className="mx-auto w-full max-w-lg rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-violet-50 p-4 shadow-sm">
                      <div className="flex items-center gap-3">
                        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-sm font-black text-white shadow-sm">
                          L
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">
                              {t("Lead")}
                            </span>
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[9px] font-semibold text-indigo-700">
                              {t("Fixed orchestrator")}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {t("plans, delegates, reviews")}
                          </div>
                        </div>
                        <div className="ml-auto">
                          <StatusBadge status={selectedRun.status} />
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-indigo-100/80 pt-3">
                        {leadTools.length ? (
                          leadTools.map((tool) => (
                            <span
                              key={tool}
                              className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-600 ring-1 ring-indigo-100"
                            >
                              {t(tool)}
                            </span>
                          ))
                        ) : (
                          <span className="text-[10px] text-slate-400">
                            {selectedRun.status === "running"
                              ? t("Lead is planning…")
                              : t("Answered directly")}
                          </span>
                        )}
                      </div>
                    </div>

                    {workerCount > 0 ? (
                      <>
                        <div className="relative mx-auto mt-4 hidden h-10 w-full max-w-3xl md:block">
                          <svg
                            aria-hidden
                            className="absolute inset-0 h-full w-full"
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                          >
                            {tasks.map((task, index) => {
                              const x = ((index + 0.5) / tasks.length) * 100;
                              return (
                                <path
                                  key={task.id}
                                  d={`M50 0 C50 52 ${x} 44 ${x} 100`}
                                  fill="none"
                                  stroke="#c7d2fe"
                                  strokeWidth="1.5"
                                  vectorEffect="non-scaling-stroke"
                                />
                              );
                            })}
                          </svg>
                        </div>
                        <div className="mx-auto my-3 h-5 w-px bg-slate-200 md:hidden" />
                        <div className={`grid gap-4 ${gridClass}`}>
                          {tasks.map((task, index) => {
                            const result = asRecord(task.result);
                            const summary = asString(result.summary);
                            const error = asString(result.error);
                            const resultVersion = asRecord(result.version);
                            const versionNumber =
                              typeof resultVersion.number === "number"
                                ? resultVersion.number
                                : null;
                            const steps =
                              typeof result.steps === "number" ? result.steps : null;
                            const tools = taskTools(task.id, events);
                            const taskDuration = durationSeconds(
                              task.createdAt,
                              task.finishedAt,
                            );
                            const taskArtifacts = artifacts.filter(
                              (artifact) => artifact.taskId === task.id,
                            );
                            const objective = task.workerSpec?.objective ?? "";
                            const accent =
                              WORKER_ACCENTS[index % WORKER_ACCENTS.length];
                            return (
                              <article
                                key={task.id}
                                className="flex h-full flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                              >
                                <div className="flex items-start gap-3">
                                  <div
                                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${accent} text-[11px] font-black text-white shadow-sm`}
                                  >
                                    {initials(task.roleTitle)}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                      <h3 className="text-sm font-bold leading-5 text-slate-900">
                                        {task.roleTitle}
                                      </h3>
                                      <StatusBadge status={task.status} />
                                    </div>
                                    <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-indigo-500">
                                      {t("Generated at runtime")}
                                    </div>
                                  </div>
                                </div>

                                <div className="mt-3 flex flex-wrap gap-1.5">
                                  {task.capabilities.map((capability) => (
                                    <span
                                      key={capability}
                                      className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-semibold text-slate-600"
                                    >
                                      {t(capability)}
                                    </span>
                                  ))}
                                </div>

                                {objective ? (
                                  <div className="mt-3">
                                    <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                                      {t("Objective")}
                                    </div>
                                    <p
                                      title={objective}
                                      className="mt-1 line-clamp-3 text-[11px] leading-5 text-slate-600"
                                    >
                                      {objective}
                                    </p>
                                  </div>
                                ) : null}

                                <div className="mt-3">
                                  <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                                    {t("Tools")}
                                  </div>
                                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    {tools.length ? (
                                      tools.map((tool) => (
                                        <span
                                          key={tool}
                                          className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[9px] text-indigo-700 ring-1 ring-indigo-100"
                                        >
                                          {t(tool)}
                                        </span>
                                      ))
                                    ) : (
                                      <span className="text-[10px] text-slate-400">
                                        {task.status === "running"
                                          ? t("No tool calls yet")
                                          : t("No tool calls")}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {taskArtifacts.length ? (
                                  <div className="mt-3 flex flex-wrap gap-1.5">
                                    {taskArtifacts.map((artifact) => (
                                      <span
                                        key={artifact.id}
                                        className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 ring-1 ring-amber-100"
                                      >
                                        {t("Artifact saved")} · {t(artifact.kind)}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}

                                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-3 text-[10px] text-slate-400">
                                  <span>
                                    {taskDuration != null
                                      ? formatDuration(taskDuration)
                                      : t("Running")}
                                  </span>
                                  {steps != null ? (
                                    <span>{t("{count} steps", { count: steps })}</span>
                                  ) : null}
                                  {versionNumber != null ? (
                                    <span className="font-semibold text-emerald-600">
                                      v{versionNumber}
                                    </span>
                                  ) : null}
                                </div>

                                {summary ? (
                                  <details className="mt-3">
                                    <summary className="cursor-pointer text-[10px] font-semibold text-indigo-600">
                                      {t("Worker summary")}
                                    </summary>
                                    <div className="mt-2 max-h-56 overflow-y-auto rounded-xl bg-slate-50 p-3 text-[11px] leading-5 text-slate-600">
                                      <MarkdownLite text={summary} />
                                    </div>
                                  </details>
                                ) : null}

                                {error ? (
                                  <p className="mt-2 text-[10px] leading-5 text-red-600">
                                    {error}
                                  </p>
                                ) : null}
                              </article>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <div className="mx-auto mt-5 max-w-lg rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs leading-5 text-slate-500">
                        {t("No workers spawned. The Lead handled this run directly.")}
                      </div>
                    )}
                  </div>

                  {hasOutputs ? (
                    <div className="mt-6 border-t border-slate-100 pt-5">
                      <div className="mb-3 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                        {t("Outputs")}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {selectedRun.version ? (
                          <Link
                            href={`/projects/${projectId}`}
                            className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 transition hover:border-emerald-300 hover:bg-emerald-50"
                          >
                            <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-emerald-600">
                              {t("Version")}
                            </div>
                            <div className="mt-1 text-lg font-bold text-slate-900">
                              v{selectedRun.version.number}
                            </div>
                            <div className="mt-1 text-[10px] font-semibold text-emerald-700">
                              {t("View in builder")} →
                            </div>
                          </Link>
                        ) : null}
                        {selectedRun.schemaRevision != null ? (
                          <div className="rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
                            <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-violet-600">
                              {t("Data model")}
                            </div>
                            <div className="mt-1 text-lg font-bold text-slate-900">
                              {t("Schema revision {n}", {
                                n: selectedRun.schemaRevision,
                              })}
                            </div>
                          </div>
                        ) : null}
                        {artifactKinds.length ? (
                          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                            <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-amber-600">
                              {t("Artifacts")}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {artifactKinds.map((kind) => (
                                <span
                                  key={kind}
                                  className="rounded-md bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-100"
                                >
                                  {t(kind)}
                                </span>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </section>

                <section className="mt-5 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-6">
                  <div className="flex items-center gap-2">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-indigo-50 text-[10px] font-bold text-indigo-600">
                      L
                    </span>
                    <h2 className="text-sm font-bold text-slate-900">
                      {t("Lead's final reply")}
                    </h2>
                  </div>
                  <div className="mt-3 rounded-2xl border border-slate-100 bg-slate-50/60 p-4 text-sm leading-6 text-slate-700">
                    {finalReply ? (
                      <MarkdownLite text={finalReply} />
                    ) : (
                      <p className="text-xs text-slate-400">
                        {selectedRun.status === "running"
                          ? t("Waiting for the Lead to reply…")
                          : t("No final reply.")}
                      </p>
                    )}
                  </div>
                </section>

                <section className="mt-5 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200 sm:p-6">
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">{t("Timeline")}</h2>
                    <span className="text-[10px] text-slate-400">
                      {t("Lead / worker activity")}
                    </span>
                  </div>
                  {timeline.length ? (
                    <ol className="relative ml-1 border-l border-slate-200">
                      {timeline.map((event) => {
                        const detail = eventDetail(event);
                        return (
                          <li key={event.id} className="relative pb-4 pl-4 last:pb-0">
                            <span
                              className={`absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full ring-2 ring-white ${eventDotClass(event)}`}
                            />
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-xs font-semibold text-slate-800">
                                {eventLabel(event)}
                              </span>
                              <span className="text-[9px] text-slate-400">
                                {eventOffset(event)}
                              </span>
                            </div>
                            {detail ? (
                              <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11px] leading-5 text-slate-500">
                                {detail}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="text-xs text-slate-400">{t("No activity recorded.")}</p>
                  )}
                </section>
              </>
            ) : (
              <section className="rounded-3xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-200">
                <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-xl">
                  ↯
                </div>
                <h2 className="text-sm font-bold text-slate-900">
                  {t("No runs yet. Start a chat in the builder.")}
                </h2>
                <Link
                  href={`/projects/${projectId}`}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
                >
                  {t("Builder")} →
                </Link>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
