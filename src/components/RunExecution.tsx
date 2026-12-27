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
  const leadTools = events.filter(
    (event) => event.type === "lead_tool" && asString(event.toolName) !== "save_plan",
  );
  const planEvent = [...events].reverse().find((event) => event.type === "plan_created");
  const planSummary = asString(planEvent?.summary);
  const planSteps = Array.isArray(planEvent?.steps)
    ? planEvent.steps
        .map((step) => {
          if (!step || typeof step !== "object") return null;
          const record = step as Record<string, unknown>;
          const title = asString(record.title);
          if (!title) return null;
          return { title, workerRole: asString(record.workerRole) };
        })
        .filter((step): step is { title: string; workerRole: string } => Boolean(step))
    : [];
  const orderedTasks = [...tasks].sort((a, b) => a.taskIndex - b.taskIndex);
  const showExecution =
    runIsRunning || orderedTasks.length > 0 || leadTools.length > 0 || status === "failed";
  const runError = status === "failed" ? error || run?.error || t("Run failed") : null;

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
        <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-semibold text-slate-500">
          <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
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
              <StatusDot
                status={status}
                label={t(
                  status === "succeeded"
                    ? "Succeeded"
                    : status === "failed"
                      ? "Failed"
                      : status === "running"
                        ? "Running"
                        : "Working…",
                )}
              />
              {durationSeconds !== null ? (
                <span className="ml-auto text-[10px] font-medium text-slate-400">
                  {t("{seconds}s", { seconds: durationSeconds })}
                </span>
              ) : null}
            </button>

            {open ? (
              <div className="relative mb-3 mt-0.5">
                <div
                  ref={executionScrollRef}
                  onScroll={measureExecutionScroll}
                  className="execution-scroll scrollbar-thin"
                >
                  <div className="run-flow">
                {planSummary || planSteps.length ? (
                  <div className="mb-3">
                    <div className="run-label">{t("Plan")}</div>
                    {planSummary ? <div className="run-value">{planSummary}</div> : null}
                    {planSteps.length ? (
                      <ol className="mt-1 space-y-0.5 text-[10.5px] leading-[1.65] text-slate-600">
                        {planSteps.map((step, index) => (
                          <li key={`${step.title}-${index}`} className="flex gap-1.5">
                            <span className="shrink-0 text-slate-400">{index + 1}.</span>
                            <span>
                              {step.title}
                              {step.workerRole ? (
                                <span className="text-slate-400"> · {step.workerRole}</span>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ol>
                    ) : null}
                  </div>
                ) : null}
                {leadTools.length || orderedTasks.length ? (
                  <div className="run-actions mb-2">
                    {leadTools.map((event) => (
                      <div key={event.key} className="flex items-center gap-1.5 py-1">
                        <ToolLine
                          label={t(toolLabelKey(asString(event.toolName) || "a tool"))}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}

                {orderedTasks.length ? (
                  <div className="run-worker-tree">
                    {orderedTasks.map((task) => {
                      const workerStatus = normStatus(task.status);
                      const toolEvents = events.filter(
                        (event) =>
                          event.type === "worker_tool" &&
                          asString(event.taskId) === task.id,
                      );
                      return (
                        <div key={task.id} className="run-worker-branch">
                          <div className="run-worker-node">
                            <div className="run-worker-head">
                              <span className="run-worker-role">{task.roleTitle}</span>
                              <StatusDot
                                status={workerStatus}
                                label={t(
                                  workerStatus === "succeeded"
                                    ? "Succeeded"
                                    : workerStatus === "failed"
                                      ? "Failed"
                                      : workerStatus === "running"
                                        ? "Running"
                                        : "Working…",
                                )}
                              />
                            </div>

                            {task.objective ? (
                              <div className="my-1">
                                <div className="run-label">{t("Goal")}</div>
                                <div className="run-value">{task.objective}</div>
                              </div>
                            ) : null}

                            {toolEvents.length || workerStatus === "running" ? (
                              <div className="my-1">
                                <div className="run-label">{t("Execution")}</div>
                                {toolEvents.length ? (
                                  <div className="flex flex-col">
                                    {toolEvents.map((event) => (
                                      <div key={event.key} className="flex items-center gap-1.5 py-[3px]">
                                        <ToolLine
                                          label={t(toolLabelKey(asString(event.toolName) || "a tool"))}
                                        />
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

                            {task.error ? (
                              <p className="my-1 text-[11px] leading-5 text-red-700">{task.error}</p>
                            ) : null}

                            {task.summary ? (
                              <div className="my-1">
                                <div className="run-label">{t("Summary")}</div>
                                <div className="run-value run-summary">
                                  <MarkdownLite text={task.summary} compact />
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {runIsRunning && !leadTools.length && !orderedTasks.length ? (
                  <div className="flex items-center gap-2 py-1 text-xs text-slate-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                    {t("Milo is starting…")}
                  </div>
                ) : null}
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
