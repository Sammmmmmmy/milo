"use client";

import { useEffect, useRef, useState } from "react";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import { toolLabelKey } from "@/lib/tool-labels";
import type { Run, Version } from "@/lib/types";

export type UiTask = {
  id: string;
  roleTitle: string;
  capabilities: string[];
  status: string;
  taskIndex: number;
  objective: string;
  summary: string | null;
  error: string | null;
};

export type UiEvent = {
  key: string;
  type: string;
  [key: string]: unknown;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normStatus(status: string | null | undefined): "succeeded" | "failed" | "running" | "idle" {
  if (status === "succeeded") return "succeeded";
  if (status === "failed") return "failed";
  if (status === "running") return "running";
  return "idle";
}

function StatusDot({
  status,
  label,
  size = "sm",
}: {
  status: "succeeded" | "failed" | "running" | "idle";
  label?: string;
  size?: "sm" | "md";
}) {
  const color =
    status === "succeeded"
      ? "bg-emerald-500"
      : status === "failed"
        ? "bg-red-500"
        : status === "running"
          ? "animate-pulse bg-amber-500"
          : "bg-slate-300";
  return (
    <span
      aria-label={label}
      title={label}
      className={`inline-block shrink-0 rounded-full ${color} ${
        size === "md" ? "h-[7px] w-[7px]" : "h-1.5 w-1.5"
      }`}
    />
  );
}

function WrenchIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="h-[11px] w-[11px] shrink-0 text-indigo-500"
    >
      <path d="M10.4 2.4a3.1 3.1 0 0 0-3.8 3.9L2.7 10.2a1.4 1.4 0 0 0 2 2l3.9-3.9a3.1 3.1 0 0 0 3.9-3.8l-1.9 1.9-1.6-.4-.4-1.6 1.8-1.9Z" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="h-3 w-3 shrink-0 text-slate-500"
    >
      {open ? <path d="M3.5 6L8 10.5L12.5 6" /> : <path d="M6 3.5L10.5 8L6 12.5" />}
    </svg>
  );
}

function ToolLine({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[10px] font-medium text-slate-500">
      <WrenchIcon />
      {label}
    </span>
  );
}

type MiloEntry =
  | { kind: "note"; key: string; text: string }
  | { kind: "tool"; key: string; tool: string; roleTitle: string; reason: string };

type TimelineItem =
  | {
      kind: "milo";
      key: string;
      entries: MiloEntry[];
    }
  | {
      kind: "worker";
      key: string;
      taskId: string;
      roleTitle: string;
      objective: string;
      tools: string[];
      startIndex: number;
      endIndex: number;
      parallel: boolean;
    }
  | { kind: "final"; key: string; direct: boolean; edited: boolean };

function buildTimeline(events: UiEvent[], tasks: UiTask[], showFinal: boolean): TimelineItem[] {
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const items: TimelineItem[] = [];
  let currentMilo: Extract<TimelineItem, { kind: "milo" }> | null = null;

  // Parallel spawn_worker calls can be emitted back-to-back before either
  // worker_started event. Match the Nth spawn with the Nth worker_started so
  // each delegation line gets the right role/reason regardless of interleaving.
  const spawnIndexByKey = new Map<string, number>();
  const startedWorkers: UiEvent[] = [];
  for (const event of events) {
    if (event.type === "lead_tool" && asString(event.toolName) === "spawn_worker") {
      spawnIndexByKey.set(event.key, spawnIndexByKey.size);
    } else if (event.type === "worker_started") {
      startedWorkers.push(event);
    }
  }

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.type === "lead_note") {
      const text = asString(event.text);
      if (text) {
        if (!currentMilo) {
          currentMilo = { kind: "milo", key: `milo-${event.key}`, entries: [] };
          items.push(currentMilo);
        }
        currentMilo.entries.push({ kind: "note", key: `note-${event.key}`, text });
      }
    } else if (event.type === "lead_tool") {
      const tool = asString(event.toolName) || "a tool";
      let roleTitle = "";
      let reason = "";
      if (tool === "spawn_worker") {
        const spawnIndex = spawnIndexByKey.get(event.key);
        const started = spawnIndex === undefined ? undefined : startedWorkers[spawnIndex];
        if (started) {
          const taskId = asString(started.taskId);
          roleTitle = taskById.get(taskId)?.roleTitle || asString(started.roleTitle);
          reason = asString(started.reason);
        }
      }
      if (!currentMilo) {
        currentMilo = { kind: "milo", key: `milo-${event.key}`, entries: [] };
        items.push(currentMilo);
      }
      currentMilo.entries.push({ kind: "tool", key: event.key, tool, roleTitle, reason });
    } else if (event.type === "worker_started") {
      const taskId = asString(event.taskId);
      const task = taskById.get(taskId);
      items.push({
        kind: "worker",
        key: `worker-${taskId || event.key}`,
        taskId,
        roleTitle: task?.roleTitle || asString(event.roleTitle),
        objective: task?.objective || asString(event.objective),
        tools: [],
        startIndex: index,
        endIndex: events.length,
        parallel: false,
      });
      currentMilo = null;
    } else if (event.type === "worker_finished") {
      const taskId = asString(event.taskId);
      const worker = items.find(
        (item): item is Extract<TimelineItem, { kind: "worker" }> =>
          item.kind === "worker" && item.taskId === taskId,
      );
      if (worker) worker.endIndex = index;
    } else if (event.type === "worker_tool") {
      const taskId = asString(event.taskId);
      const worker = items.find(
        (item): item is Extract<TimelineItem, { kind: "worker" }> =>
          item.kind === "worker" && item.taskId === taskId,
      );
      if (worker) worker.tools.push(asString(event.toolName) || "a tool");
    }
  }

  const workers = items.filter(
    (item): item is Extract<TimelineItem, { kind: "worker" }> => item.kind === "worker",
  );
  for (let i = 0; i < workers.length; i += 1) {
    for (let j = i + 1; j < workers.length; j += 1) {
      const a = workers[i];
      const b = workers[j];
      if (a.startIndex < b.endIndex && b.startIndex < a.endIndex) {
        a.parallel = true;
        b.parallel = true;
      }
    }
  }

  if (showFinal) {
    const edited = events.some(
      (event) =>
        event.type === "lead_tool" &&
        ["write_app", "write_file", "edit_file", "delete_file", "commit_version", "commit_schema"].includes(
          asString(event.toolName),
        ),
    );
    items.push({ kind: "final", key: "final", direct: tasks.length === 0, edited });
  }
  return items;
}

export default function RunExecution({
  tasks,
  events,
  run,
  running,
  error,
  version,
  leadContent,
  onPreviewVersion,
  open,
  onToggle,
}: {
  tasks: UiTask[];
  events: UiEvent[];
  run: Run | null;
  running: boolean;
  error: string | null;
  version: Version | null;
  leadContent: string | null;
  onPreviewVersion: (versionId: string) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  const executionScrollRef = useRef<HTMLDivElement>(null);
  const [executionScrollable, setExecutionScrollable] = useState(false);
  const [executionAtBottom, setExecutionAtBottom] = useState(true);

  function measureExecutionScroll() {
    const element = executionScrollRef.current;
    if (!element) return;
    const scrollable = element.scrollHeight > element.clientHeight + 2;
    setExecutionScrollable(scrollable);
    setExecutionAtBottom(
      !scrollable || element.scrollTop + element.clientHeight >= element.scrollHeight - 4,
    );
  }

  const runIsRunning = running || run?.status === "running";
  const status: "succeeded" | "failed" | "running" | "idle" = running
    ? "running"
    : normStatus(run?.status);
  const leadTools = events.filter((event) => event.type === "lead_tool");
  const orderedTasks = [...tasks].sort((a, b) => a.taskIndex - b.taskIndex);
  const taskById = new Map(orderedTasks.map((task) => [task.id, task]));
  const timeline = buildTimeline(events, orderedTasks, Boolean(leadContent));
  const showExecution =
    Boolean(run) ||
    runIsRunning ||
    orderedTasks.length > 0 ||
    leadTools.length > 0 ||
    status === "failed";
  const runError = status === "failed" ? error || run?.error || t("Run failed") : null;

  function statusLabel(value: "succeeded" | "failed" | "running" | "idle"): string {
    return t(
      value === "succeeded"
        ? "Succeeded"
        : value === "failed"
          ? "Failed"
          : value === "running"
            ? "Running"
            : "Working…",
    );
  }

  useEffect(() => {
    if (!runIsRunning) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [runIsRunning]);

  let durationSeconds: number | null = null;
  if (run?.startedAt) {
    const started = new Date(run.startedAt).getTime();
    if (Number.isFinite(started)) {
      const end = runIsRunning
        ? now
        : run.finishedAt
          ? new Date(run.finishedAt).getTime()
          : started;
      if (Number.isFinite(end)) durationSeconds = Math.max(1, Math.round((end - started) / 1000));
    }
  }

  useEffect(() => {
    if (!open) return;
    const element = executionScrollRef.current;
    if (!element) return;
    const frame = window.requestAnimationFrame(measureExecutionScroll);
    const observer = new ResizeObserver(measureExecutionScroll);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, leadTools.length, orderedTasks.length, events, tasks]);

  if (!showExecution && !leadContent && !runError) return null;

  const versionCard = version ? (
    <div className="mt-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2.5">
      <div className="flex items-center gap-1.5">
        <span aria-hidden className="text-[11px] leading-none text-indigo-500">
          ▤
        </span>
        <span className="text-[11.5px] font-bold text-indigo-900">
          {t("Version v{n} created", { n: version.number })}
        </span>
        <button
          type="button"
          onClick={() => onPreviewVersion(version.id)}
          className="ml-auto rounded-md bg-white px-2 py-1 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200 transition hover:bg-indigo-100"
        >
          {t("Preview")}
        </button>
      </div>
      {version.summary ? (
        <div className="mt-1.5">
          <MarkdownLite text={version.summary} compact />
        </div>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="flex justify-start">
      <div className="w-full max-w-[96%]">
        <div className="mb-1.5 flex items-center px-1 text-[12.5px] font-bold text-slate-700">
          {t("Milo")}
        </div>

        {showExecution ? (
          <>
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={open}
              className="flex w-full items-center gap-2 px-1 py-1 text-left"
            >
              <ChevronIcon open={open} />
              <span className="text-[11.5px] font-bold text-slate-700">
                {open ? t("Hide execution") : t("View execution")}
              </span>
              <StatusDot status={status} label={statusLabel(status)} />
              {durationSeconds !== null ? (
                <span className="ml-auto shrink-0 text-[10px] font-medium text-slate-400">
                  {t("{seconds}s", { seconds: durationSeconds })}
                </span>
              ) : null}
            </button>

            {open ? (
              <div className="relative mb-3 mt-0.5 pl-3">
                <div
                  ref={executionScrollRef}
                  onScroll={measureExecutionScroll}
                  className="execution-scroll scrollbar-thin"
                >
                  <div className="run-timeline">
                    {timeline.length === 0 && runIsRunning ? (
                      <div className="flex items-center gap-2 py-1 text-[10px] text-slate-400">
                        <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
                        {t("Milo is starting…")}
                      </div>
                    ) : null}
                    {timeline.map((item) => {
                      if (item.kind === "milo") {
                        return (
                          <div key={item.key} data-kind="milo" className="run-tl-item">
                            <div className="run-tl-head">
                              <span className="run-tl-actor">{t("Milo")}</span>
                            </div>
                            <div className="run-tl-actions">
                              {item.entries.map((entry) =>
                                entry.kind === "note" ? (
                                  <p key={entry.key} className="run-tl-note-text">
                                    {entry.text}
                                  </p>
                                ) : (
                                  <div key={entry.key} className="run-tl-action">
                                    <ToolLine
                                      label={
                                        entry.tool === "spawn_worker" && entry.roleTitle
                                          ? t("Delegate to {role}", { role: entry.roleTitle })
                                          : t(toolLabelKey(entry.tool))
                                      }
                                    />
                                    {entry.reason ? (
                                      <span className="run-tl-reason">— {entry.reason}</span>
                                    ) : null}
                                  </div>
                                ),
                              )}
                            </div>
                          </div>
                        );
                      }

                      if (item.kind === "worker") {
                        const task = taskById.get(item.taskId);
                        const workerStatus = normStatus(task?.status);
                        const role = task?.roleTitle || item.roleTitle || t("worker");
                        const objective = task?.objective || item.objective;
                        const summary = task?.summary ?? null;
                        const workerError = task?.error ?? null;
                        return (
                          <div key={item.key} data-kind="worker" className="run-tl-item">
                            <div className="run-worker-head">
                              <span className="run-worker-role">{role}</span>
                              <StatusDot status={workerStatus} label={statusLabel(workerStatus)} />
                              <span className="run-tl-kind">{t("worker")}</span>
                              {item.parallel ? (
                                <span className="run-tl-parallel">{t("Parallel")}</span>
                              ) : null}
                            </div>

                            {objective ? (
                              <div className="my-1">
                                <div className="run-label">{t("Goal")}</div>
                                <div className="run-value">{objective}</div>
                              </div>
                            ) : null}

                            {item.tools.length || workerStatus === "running" ? (
                              <div className="my-1">
                                <div className="run-label">{t("Execution")}</div>
                                {item.tools.length ? (
                                  <div className="flex flex-col">
                                    {item.tools.map((tool, toolIndex) => (
                                      <div
                                        key={`${item.key}-tool-${toolIndex}`}
                                        className="flex items-center gap-1.5 py-[3px]"
                                      >
                                        <ToolLine label={t(toolLabelKey(tool))} />
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-2 py-0.5 text-[10px] text-slate-400">
                                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
                                    {t("Working…")}
                                  </div>
                                )}
                              </div>
                            ) : null}

                            {workerError ? (
                              <p className="my-1 text-[11px] leading-5 text-red-700">{workerError}</p>
                            ) : null}

                            {summary ? (
                              <div className="my-1">
                                <div className="run-label">{t("Summary")}</div>
                                <div className="run-value run-summary">
                                  <MarkdownLite text={summary} compact />
                                </div>
                              </div>
                            ) : null}

                            {workerStatus === "succeeded" || workerStatus === "failed" ? (
                              <div className="run-tl-return">
                                {workerStatus === "succeeded"
                                  ? t("Done · back to Milo")
                                  : t("Failed · back to Milo")}
                              </div>
                            ) : null}
                          </div>
                        );
                      }

                      return (
                        <div key={item.key} data-kind="final" className="run-tl-item">
                          <div className="run-tl-head">
                            <span className="run-tl-actor">{t("Milo")}</span>
                            <span className="run-tl-note">
                              {item.direct
                                ? item.edited
                                  ? t("Edited and replied")
                                  : t("Answered directly")
                                : t("Summarized and replied")}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div
                  aria-hidden
                  className={`execution-fade pointer-events-none absolute inset-x-0 bottom-0 h-9 transition-opacity duration-200 ${
                    executionScrollable && !executionAtBottom ? "opacity-100" : "opacity-0"
                  }`}
                />
              </div>
            ) : null}
          </>
        ) : null}

        {runError ? (
          <div className="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700">
            {runError}
          </div>
        ) : null}

        {leadContent ? (
          <div className="leadbubble rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-2.5 text-sm leading-6 text-slate-700 shadow-sm">
            <MarkdownLite text={leadContent} />
            {versionCard}
          </div>
        ) : versionCard}
      </div>
    </div>
  );
}
