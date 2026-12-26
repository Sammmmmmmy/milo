"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import AppFrame from "./AppFrame";
import LanguageToggle from "./LanguageToggle";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import { formatDateTime } from "@/lib/i18n";
import type {
  AgentEvent,
  AgentTask,
  Message,
  Project,
  ProjectState,
  Version,
} from "@/lib/types";

type Tab = "preview" | "code" | "data" | "versions";

type UiTask = {
  id: string;
  roleTitle: string;
  capabilities: string[];
  status: string;
  taskIndex: number;
  summary: string | null;
  error: string | null;
};

type UiEvent = {
  key: string;
  type: string;
  [key: string]: unknown;
};

const VISIBLE_EVENTS = new Set([
  "lead_tool",
  "worker_started",
  "worker_tool",
  "artifact_saved",
  "schema_committed",
  "version_created",
  "worker_finished",
  "run_failed",
]);

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toUiTasks(tasks: AgentTask[]): UiTask[] {
  return tasks.map((task) => {
    const result = (task.result ?? null) as { summary?: string; error?: string } | null;
    return {
      id: task.id,
      roleTitle: task.roleTitle,
      capabilities: task.capabilities,
      status: task.status,
      taskIndex: task.taskIndex,
      summary: result?.summary ?? null,
      error: result?.error ?? null,
    };
  });
}

function toUiEvents(events: AgentEvent[]): UiEvent[] {
  return events.map((event) => ({
    ...(event.payload as Record<string, unknown>),
    key: `srv-${event.id}`,
    type: asString(event.payload.type) || event.type,
  }));
}

async function consumeSse(
  response: Response,
  onEvent: (event: Record<string, unknown>) => void,
): Promise<void> {
  if (!response.body) throw new Error("The server returned no response stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const flushBlock = (block: string) => {
    const dataLines = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (!dataLines.length) return;
    try {
      onEvent(JSON.parse(dataLines.join("\n")) as Record<string, unknown>);
    } catch {
      // Ignore malformed event lines.
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      flushBlock(block);
      boundary = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) flushBlock(buffer);
}

export default function BuilderClient({
  initialState,
  initialPrompt,
}: {
  initialState: ProjectState;
  initialPrompt?: string;
}) {
  const [project, setProject] = useState<Project>(initialState.project);
  const [messages, setMessages] = useState<Message[]>(initialState.messages);
  const [versions, setVersions] = useState<Version[]>(initialState.versions);
  const [tasks, setTasks] = useState<UiTask[]>(toUiTasks(initialState.tasks));
  const [events, setEvents] = useState<UiEvent[]>(toUiEvents(initialState.events));
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    initialState.project.currentVersionId,
  );
  const [tab, setTab] = useState<Tab>("preview");
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const autoSentRef = useRef(false);
  const eventSeq = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { language, t } = useLanguage();

  const projectId = project.id;
  const currentVersion = versions.find((version) => version.id === project.currentVersionId) ?? null;
  const selectedVersion =
    versions.find((version) => version.id === selectedVersionId) ??
    currentVersion ??
    versions[0] ??
    null;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, events]);

  function applyState(state: ProjectState, selectCurrent: boolean) {
    setProject(state.project);
    setMessages(state.messages);
    setVersions(state.versions);
    setTasks(toUiTasks(state.tasks));
    setEvents(toUiEvents(state.events));
    if (selectCurrent) setSelectedVersionId(state.project.currentVersionId);
  }

  async function refreshState(selectCurrent = false): Promise<void> {
    const response = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
    if (!response.ok) return;
    const state = (await response.json()) as ProjectState;
    applyState(state, selectCurrent);
  }

  async function sendMessage(override?: string): Promise<void> {
    const text = (override ?? input).trim();
    if (!text || running) return;
    const optimisticId = `temp_${Date.now()}`;
    setInput("");
    setError(null);
    setStatus(t("Starting agent run…"));
    setRunning(true);
    setEvents([]);
    setTasks([]);
    eventSeq.current = 0;
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        projectId,
        role: "user",
        content: text,
        createdAt: new Date().toISOString(),
      },
    ]);

    let sawVersion = false;

    const handleEvent = (raw: Record<string, unknown>) => {
      const type = asString(raw.type) || "event";
      const event = {
        ...raw,
        type,
        key: `live-${++eventSeq.current}`,
      } as UiEvent;

      if (type === "assistant_message") {
        const content = asString(raw.content);
        if (content) {
          setMessages((prev) => [
            ...prev,
            {
              id: `lead_${Date.now()}`,
              projectId,
              role: "assistant",
              content,
              createdAt: new Date().toISOString(),
            },
          ]);
        }
        return;
      }

      if (type === "worker_started") {
        const taskId = asString(raw.taskId);
        if (taskId) {
          setTasks((prev) => {
            if (prev.some((task) => task.id === taskId)) return prev;
            return [
              ...prev,
              {
                id: taskId,
                roleTitle: asString(raw.roleTitle) || t("Worker"),
                capabilities: Array.isArray(raw.capabilities)
                  ? raw.capabilities.map(String)
                  : [],
                status: "running",
                taskIndex: prev.length,
                summary: null,
                error: null,
              },
            ];
          });
        }
        setStatus(t('Worker "{role}" is working…', { role: asString(raw.roleTitle) || t("Worker") }));
      } else if (type === "worker_finished") {
        const taskId = asString(raw.taskId);
        const ok = raw.ok === true;
        setTasks((prev) =>
          prev.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  status: ok ? "succeeded" : "failed",
                  summary: asString(raw.summary),
                  error: raw.error ? asString(raw.error) : null,
                }
              : task,
          ),
        );
        setStatus(
          ok
            ? t('Worker "{role}" finished.', { role: asString(raw.roleTitle) || t("Worker") })
            : t('Worker "{role}" needs attention.', { role: asString(raw.roleTitle) || t("Worker") }),
        );
      } else if (type === "version_created") {
        sawVersion = true;
        setStatus(t("Version v{n} created.", { n: String(raw.versionNumber ?? "?") }));
      } else if (type === "worker_tool") {
        setStatus(t("Worker is calling {tool}…", { tool: t(asString(raw.toolName) || "a tool") }));
      } else if (type === "lead_tool") {
        setStatus(t("Lead is using {tool}…", { tool: t(asString(raw.toolName) || "a tool") }));
      } else if (type === "lead_step") {
        setStatus(t("Lead is planning…"));
      } else if (type === "run_failed") {
        setError(asString(raw.error) || t("The agent run failed."));
        setStatus("");
      } else if (type === "run_finished") {
        setStatus(t("Run complete."));
      }

      setEvents((prev) => [...prev, event]);
    };

    try {
      const response = await fetch(`/api/projects/${projectId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, language }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || t("Could not start the agent run"));
      }
      await consumeSse(response, handleEvent);
      await refreshState(true);
      if (sawVersion) setTab("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Something went wrong"));
      try {
        await refreshState(true);
      } catch {
        // keep optimistic state
      }
    } finally {
      setRunning(false);
      setStatus("");
    }
  }

  useEffect(() => {
    if (!initialPrompt || autoSentRef.current) return;
    autoSentRef.current = true;
    window.history.replaceState(null, "", `/projects/${projectId}`);
    void sendMessage(initialPrompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt, projectId]);

  async function publishCurrent(): Promise<void> {
    if (!project.currentVersionId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || t("Could not publish"));
      await refreshState(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not publish"));
    } finally {
      setBusy(false);
    }
  }

  async function previewVersion(versionId: string): Promise<void> {
    if (!versions.some((version) => version.id === versionId)) {
      try {
        await refreshState(false);
      } catch {
        // ignore
      }
    }
    setSelectedVersionId(versionId);
    setTab("preview");
  }

  async function rollbackTo(versionId: string): Promise<void> {
    if (busy || running) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || t("Could not restore version"));
      await refreshState(true);
      setTab("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not restore version"));
    } finally {
      setBusy(false);
    }
  }

  const visibleEvents = events.filter((event) => VISIBLE_EVENTS.has(event.type));

  function renderEvent(event: UiEvent) {
    const taskId = asString(event.taskId);
    const task = tasks.find((candidate) => candidate.id === taskId);
    const roleTitle = asString(event.roleTitle) || task?.roleTitle || t("Worker");

    switch (event.type) {
      case "lead_tool":
        return (
          <div key={event.key} className="flex items-center gap-2 px-1 text-[11px] text-slate-400">
            <span className="h-1 w-1 rounded-full bg-slate-300" />
            {t("Lead →")}{" "}
            <span className="font-mono text-slate-500">{t(asString(event.toolName))}</span>
          </div>
        );
      case "worker_started":
        return (
          <div key={event.key} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="grid h-5 w-5 place-items-center rounded-md bg-indigo-50 text-[10px] font-bold text-indigo-600">
                W
              </span>
              <span className="text-xs font-semibold text-slate-800">
                {t("Spawned worker")} · {roleTitle}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {(Array.isArray(event.capabilities) ? event.capabilities : []).map((capability) => (
                <span
                  key={String(capability)}
                  className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500"
                >
                  {t(String(capability))}
                </span>
              ))}
            </div>
          </div>
        );
      case "worker_tool":
        return (
          <div key={event.key} className="flex items-center gap-2 px-1 text-[11px] text-slate-400">
            <span className="h-1 w-1 rounded-full bg-slate-300" />
            {roleTitle} →{" "}
            <span className="font-mono text-slate-500">{t(asString(event.toolName))}</span>
          </div>
        );
      case "artifact_saved":
        return (
          <div key={event.key} className="flex items-center gap-2 px-1 text-[11px] text-slate-500">
            <span className="text-indigo-400">◈</span>
            {t("Artifact saved")} · {t(asString(event.kind))}
          </div>
        );
      case "schema_committed":
        return (
          <div key={event.key} className="flex items-center gap-2 px-1 text-[11px] text-slate-500">
            <span className="text-emerald-500">▣</span>
            {t("Schema committed · revision {rev} · {count} tables", {
              rev: String(event.schemaRevision ?? "?"),
              count: String(event.tableCount ?? "?"),
            })}
          </div>
        );
      case "version_created": {
        const versionId = asString(event.versionId);
        return (
          <div
            key={event.key}
            className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 shadow-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-800">
                <span className="text-indigo-500">▤</span>
                {t("Version v{n} created", { n: String(event.versionNumber ?? "?") })}
              </div>
              <button
                type="button"
                onClick={() => void previewVersion(versionId)}
                className="rounded-md bg-white px-2 py-1 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200 transition hover:bg-indigo-100"
              >
                {t("Preview")}
              </button>
            </div>
            {asString(event.summary) ? (
              <p className="mt-1.5 line-clamp-3 text-[11px] leading-5 text-slate-600">
                {asString(event.summary)}
              </p>
            ) : null}
            <div className="mt-1.5 text-[10px] text-indigo-500">
              {t("{bytes} bytes", { bytes: Number(event.bytes ?? 0).toLocaleString() })}
            </div>
          </div>
        );
      }
      case "worker_finished":
        return (
          <div
            key={event.key}
            className={`rounded-xl border p-3 shadow-sm ${
              event.ok === true
                ? "border-emerald-200 bg-emerald-50/60"
                : "border-red-200 bg-red-50/60"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <span>{event.ok === true ? "✓" : "!"}</span>
              <span className={event.ok === true ? "text-emerald-800" : "text-red-800"}>
                {t(event.ok === true ? "Worker finished" : "Worker needs attention")} · {roleTitle}
              </span>
            </div>
            {asString(event.summary) ? (
              <div className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-white/70 p-2">
                <MarkdownLite text={asString(event.summary)} />
              </div>
            ) : null}
            {asString(event.error) ? (
              <p className="mt-2 text-[11px] leading-5 text-red-700">{asString(event.error)}</p>
            ) : null}
          </div>
        );
      case "run_failed":
        return (
          <div
            key={event.key}
            className="rounded-xl border border-red-200 bg-red-50 p-3 text-[11px] leading-5 text-red-700"
          >
            {t("Run failed")} · {asString(event.error) || t("Unknown error")}
          </div>
        );
      default:
        return null;
    }
  }

  return (
    <div className="min-h-screen bg-[#f5f6fb]">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="flex h-16 flex-wrap items-center gap-x-3 gap-y-1 px-4 sm:px-5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-indigo-600 text-sm font-black text-white">
              M
            </span>
            <span className="text-sm font-bold tracking-tight text-slate-900">Molecule</span>
          </Link>
          <span className="hidden h-5 w-px bg-slate-200 sm:block" />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-800">{project.name}</div>
            <div className="text-[11px] text-slate-400">
              {currentVersion ? t("current v{n}", { n: currentVersion.number }) : t("no version yet")}
              {project.publishedVersionId && currentVersion && project.publishedVersionId !== project.currentVersionId
                ? ` · ${t("published v{n}", {
                    n: versions.find((v) => v.id === project.publishedVersionId)?.number ?? "?",
                  })}`
                : ""}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <LanguageToggle />
            {project.publishedVersionId ? (
              <a
                href={`/p/${project.id}`}
                target="_blank"
                rel="noreferrer"
                className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 sm:inline-flex"
              >
                {t("Public link ↗")}
              </a>
            ) : null}
            {currentVersion ? (
              project.publishedVersionId === project.currentVersionId ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {t("Published")}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void publishCurrent()}
                  disabled={busy || running}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? t("Publishing…") : t("Publish v{n}", { n: currentVersion.number })}
                </button>
              )
            ) : null}
          </div>
        </div>
      </header>

      <main className="flex flex-col lg:h-[calc(100dvh-4rem)] lg:flex-row">
        <section className="flex h-[72vh] min-h-0 shrink-0 flex-col border-b border-slate-200 bg-white lg:h-auto lg:w-[430px] lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              {t("Agents")}
            </span>
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white">
                <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
                {t("Lead")}
              </span>
              {tasks.map((task) => (
                <span
                  key={task.id}
                  title={`${task.capabilities.join(" · ")}`}
                  className={`inline-flex max-w-[190px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    task.status === "running"
                      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                      : task.status === "succeeded"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-red-200 bg-red-50 text-red-700"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      task.status === "running"
                        ? "animate-pulse bg-indigo-500"
                        : task.status === "succeeded"
                          ? "bg-emerald-500"
                          : "bg-red-500"
                    }`}
                  />
                  <span className="truncate">{task.roleTitle}</span>
                </span>
              ))}
            </div>
          </div>

          <div ref={scrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {messages.length === 0 && !running ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-sm leading-6 text-slate-500">
                {t(
                  "Tell the Lead what to build. It will create the app, commit a schema, and produce a version you can preview, publish, and roll back.",
                )}
              </div>
            ) : null}

            <div className="flex flex-col gap-3">
              {messages.map((message) =>
                message.role === "user" ? (
                  <div key={message.id} className="flex justify-end">
                    <div className="max-w-[92%] rounded-2xl rounded-br-md bg-indigo-600 px-3.5 py-2.5 text-sm leading-6 text-white shadow-sm">
                      <div className="whitespace-pre-wrap break-words">{message.content}</div>
                    </div>
                  </div>
                ) : (
                  <div key={message.id} className="flex justify-start">
                    <div className="max-w-[96%]">
                      <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-semibold text-slate-500">
                        <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                        {t("Lead")}
                      </div>
                      <div className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-2.5 text-sm leading-6 text-slate-700 shadow-sm">
                        <MarkdownLite text={message.content} />
                      </div>
                    </div>
                  </div>
                ),
              )}
            </div>

            {running || visibleEvents.length > 0 ? (
              <div className="mt-5">
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    {t("Working Process")}
                  </span>
                  {running ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-600">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
                      {t("Live")}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">{visibleEvents.map((event) => renderEvent(event))}</div>
                {running && visibleEvents.length === 0 ? (
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
                    {t("Lead is starting…")}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="border-t border-slate-100 bg-white p-3">
            {error ? (
              <div className="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700">
                {error}
              </div>
            ) : null}
            {running ? (
              <div className="mb-2 flex items-center gap-2 text-xs text-slate-500">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
                {status || t("Working…")}
              </div>
            ) : null}
            <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-indigo-300 focus-within:ring-2 focus-within:ring-indigo-100">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
                rows={2}
                maxLength={20_000}
                disabled={running || busy}
                placeholder={t("Ask for a change, or describe a new app…")}
                className="w-full resize-none rounded-xl border-0 bg-transparent px-2 py-1.5 text-sm leading-6 text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-60"
              />
              <div className="flex items-center justify-between gap-2 px-1 pt-1">
                <span className="text-[10px] text-slate-400">
                  {t("Enter to send · Shift+Enter for a new line")}
                </span>
                <button
                  type="button"
                  disabled={running || busy || !input.trim()}
                  onClick={() => void sendMessage()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {running ? t("Building…") : t("Send")}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="flex min-h-[70vh] min-w-0 flex-1 flex-col bg-white lg:min-h-0">
          <div className="flex items-center gap-1 border-b border-slate-200 px-3 py-2">
            {(
              [
                ["preview", t("Preview")],
                ["code", t("Code")],
                ["data", t("Data")],
                ["versions", versions.length ? `${t("Versions")} · ${versions.length}` : t("Versions")],
              ] as Array<[Tab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === key
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2">
              {selectedVersion ? (
                <span className="hidden text-[11px] text-slate-400 sm:inline">
                  {t("viewing v{n}", { n: selectedVersion.number })}
                  {selectedVersion.id !== project.currentVersionId ? ` ${t("(not current)")}` : ""}
                </span>
              ) : null}
            </div>
          </div>

          {tab === "preview" ? (
            selectedVersion ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">v{selectedVersion.number}</span>
                  {selectedVersion.id === project.currentVersionId ? (
                    <span className="rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-600">
                      {t("current")}
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-700">
                      {t("not current")}
                    </span>
                  )}
                  {selectedVersion.id === project.publishedVersionId ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-700">
                      {t("published")}
                    </span>
                  ) : null}
                  {selectedVersion.summary ? (
                    <span className="truncate text-slate-400">{selectedVersion.summary}</span>
                  ) : null}
                </div>
                <div className="min-h-0 flex-1 bg-white">
                  <AppFrame
                    key={selectedVersion.id}
                    html={selectedVersion.html}
                    projectId={project.id}
                    className="h-full w-full"
                  />
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-xl">✦</div>
                <div className="text-sm font-semibold text-slate-700">{t("No app yet")}</div>
                <p className="max-w-xs text-xs leading-5 text-slate-400">
                  {t(
                    "Send a prompt in the chat. The Lead will spawn a worker, and the generated app will appear here.",
                  )}
                </p>
              </div>
            )
          ) : null}

          {tab === "code" ? (
            selectedVersion ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-500">
                  <span>
                    {t("{chars} characters · HTML/CSS/JS", {
                      chars: selectedVersion.html.length.toLocaleString(),
                    })}
                  </span>
                  <span className="font-mono text-slate-400">{selectedVersion.id}</span>
                </div>
                <pre className="scrollbar-thin min-h-0 flex-1 overflow-auto bg-slate-950 p-4 text-[11px] leading-5 text-slate-200">
                  <code>{selectedVersion.html}</code>
                </pre>
              </div>
            ) : (
              <EmptyPanel text={t("No version yet.")} />
            )
          ) : null}

          {tab === "data" ? (
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-800">{t("App database")}</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {t(
                      "Schema revision {revision}. Every table also has automatic id and created_at columns.",
                      { revision: project.schemaRevision },
                    )}
                  </p>
                </div>
              </div>
              {project.schemaSnapshot.tables.length === 0 ? (
                <EmptyPanel
                  text={t(
                    "No schema committed yet. Ask the Lead to build an app with persistent data.",
                  )}
                />
              ) : (
                <div className="flex flex-col gap-3">
                  {project.schemaSnapshot.tables.map((table) => (
                    <div key={table.name} className="rounded-xl border border-slate-200 bg-white p-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-800">{table.name}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                          {t("{count} columns", { count: table.columns.length })}
                        </span>
                      </div>
                      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                        {table.columns.map((column) => (
                          <div
                            key={column.name}
                            className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-mono text-slate-700">{column.name}</span>
                            <span className="text-slate-400">{column.type}</span>
                          </div>
                        ))}
                        <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono text-slate-400">id</span>
                          <span className="text-slate-300">{t("auto")}</span>
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono text-slate-400">created_at</span>
                          <span className="text-slate-300">{t("auto")}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {tab === "versions" ? (
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-4">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-slate-800">{t("Version history")}</h2>
                <p className="mt-1 text-xs leading-5 text-slate-400">
                  {t(
                    "Every successful write_app creates a version. Restoring changes code only; the database and schema are not rolled back. Publish the current version to update the public link.",
                  )}
                </p>
              </div>
              {versions.length === 0 ? (
                <EmptyPanel text={t("No versions yet.")} />
              ) : (
                <div className="flex flex-col gap-3">
                  {versions.map((version) => {
                    const isCurrent = version.id === project.currentVersionId;
                    const isPublished = version.id === project.publishedVersionId;
                    const isSelected = version.id === selectedVersionId;
                    return (
                      <div
                        key={version.id}
                        className={`rounded-xl border p-3 ${
                          isSelected
                            ? "border-indigo-300 bg-indigo-50/30"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">v{version.number}</span>
                          {isCurrent ? (
                            <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                              {t("current")}
                            </span>
                          ) : null}
                          {isPublished ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              {t("published")}
                            </span>
                          ) : null}
                          <span className="ml-auto text-[10px] text-slate-400">
                            {formatDateTime(version.createdAt, language)}
                          </span>
                        </div>
                        {version.summary ? (
                          <p className="mt-1.5 text-xs leading-5 text-slate-500">{version.summary}</p>
                        ) : (
                          <p className="mt-1.5 text-xs italic text-slate-400">{t("No summary.")}</p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedVersionId(version.id);
                              setTab("preview");
                            }}
                            className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                          >
                            {t("View")}
                          </button>
                          {!isCurrent ? (
                            <button
                              type="button"
                              disabled={busy || running}
                              onClick={() => void rollbackTo(version.id)}
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {t("Restore as current")}
                            </button>
                          ) : null}
                          <span className="text-[10px] text-slate-400">
                            {t("{chars} chars", {
                              chars: version.html.length.toLocaleString(),
                            })}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}

function EmptyPanel({ text }: { text: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-10 text-center text-sm text-slate-400">
      {text}
    </div>
  );
}
