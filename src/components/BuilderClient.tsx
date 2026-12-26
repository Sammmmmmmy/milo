"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import AppFrame from "./AppFrame";
import CodeViewer from "./CodeViewer";
import LanguageToggle from "./LanguageToggle";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import WorkflowCanvas from "./WorkflowCanvas";
import { formatDateTime } from "@/lib/i18n";
import type {
  AgentEvent,
  AgentTask,
  Message,
  MessageImage,
  Project,
  ProjectState,
  Version,
} from "@/lib/types";

type Tab = "preview" | "code" | "data" | "versions" | "workflow";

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

const MAX_IMAGE_COUNT = 4;
const MAX_IMAGE_DATA_URL_CHARS = 2_500_000;
const MAX_IMAGE_FILE_BYTES = 12 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("unreadable"));
    image.src = dataUrl;
  });
}

async function fileToMessageImage(file: File): Promise<MessageImage> {
  if (!ACCEPTED_IMAGE_TYPES.has(file.type)) throw new Error("unsupported");
  if (file.size > MAX_IMAGE_FILE_BYTES) throw new Error("too-large");
  const original = await readFileAsDataUrl(file);
  if (file.type === "image/gif" || file.size <= 900_000) {
    if (original.length > MAX_IMAGE_DATA_URL_CHARS) throw new Error("too-large");
    return { dataUrl: original, name: file.name || "image", mime: file.type };
  }

  const image = await loadImageElement(original);
  const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("unreadable");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const compressed = canvas.toDataURL("image/jpeg", 0.84);
  if (compressed.length > MAX_IMAGE_DATA_URL_CHARS) throw new Error("too-large");
  return {
    dataUrl: compressed,
    name: `${(file.name || "image").replace(/\.[^.]+$/, "")}.jpg`,
    mime: "image/jpeg",
  };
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
  const [attachments, setAttachments] = useState<MessageImage[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const autoSentRef = useRef(false);
  const eventSeq = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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

  async function addFiles(files: File[]): Promise<void> {
    if (running || busy) return;
    setAttachmentError(null);
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (!imageFiles.length) {
      setAttachmentError(t("Unsupported image type"));
      return;
    }
    const remaining = MAX_IMAGE_COUNT - attachments.length;
    if (remaining <= 0) {
      setAttachmentError(t("Up to 4 images per message"));
      return;
    }
    if (imageFiles.length > remaining) {
      setAttachmentError(t("Up to 4 images per message"));
    }
    const results: MessageImage[] = [];
    for (const file of imageFiles.slice(0, remaining)) {
      try {
        results.push(await fileToMessageImage(file));
      } catch (err) {
        const code = err instanceof Error ? err.message : "";
        setAttachmentError(
          t(
            code === "unsupported"
              ? "Unsupported image type"
              : code === "too-large"
                ? "Image is too large"
                : "Could not read image",
          ),
        );
      }
    }
    if (results.length) {
      setAttachments((previous) => [...previous, ...results].slice(0, MAX_IMAGE_COUNT));
    }
  }

  async function sendMessage(override?: string): Promise<void> {
    const text = (override ?? input).trim();
    const pendingImages = attachments;
    if ((!text && !pendingImages.length) || running) return;
    const optimisticId = `temp_${Date.now()}`;
    setInput("");
    setAttachments([]);
    setAttachmentError(null);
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
        images: pendingImages,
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
              images: [],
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
        body: JSON.stringify({ message: text, language, images: pendingImages }),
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
            <span className="text-violet-400">▣</span>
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
            className={`rounded-xl border bg-white p-3 shadow-sm ${
              event.ok === true ? "border-slate-200" : "border-red-200"
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <span
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] ${
                  event.ok === true
                    ? "bg-emerald-50 text-emerald-600"
                    : "bg-red-50 text-red-600"
                }`}
              >
                {event.ok === true ? "✓" : "!"}
              </span>
              <span className={event.ok === true ? "text-slate-800" : "text-red-800"}>
                {t(event.ok === true ? "Worker finished" : "Worker needs attention")} · {roleTitle}
              </span>
            </div>
            {asString(event.summary) ? (
              <div className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-slate-50 p-2.5">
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
                className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 sm:inline-flex"
              >
                <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M14 4h6v6" />
                  <path d="M20 4 10 14" />
                  <path d="M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5" />
                </svg>
                {t("Public link")}
              </a>
            ) : null}
            {currentVersion ? (
              project.publishedVersionId === project.currentVersionId ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {t("Published")}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void publishCurrent()}
                  disabled={busy || running}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M12 19V5" />
                    <path d="m5 12 7-7 7 7" />
                  </svg>
                  {busy ? t("Publishing…") : t("Publish v{n}", { n: currentVersion.number })}
                </button>
              )
            ) : null}
          </div>
        </div>
      </header>

      <main className="flex flex-col lg:h-[calc(100dvh-4rem)] lg:flex-row">
        <section className="flex h-[72vh] min-h-0 shrink-0 flex-col border-b border-slate-200 bg-white lg:h-auto lg:w-[430px] lg:border-b-0 lg:border-r">
          <div className="border-b border-slate-100 px-4 py-2.5">
            <div className="roster-scroll flex items-center gap-1.5 overflow-x-auto">
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white">
                <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
                {t("Lead")}
              </span>
              {tasks.map((task) => (
                <span
                  key={task.id}
                  title={`${task.capabilities.join(" · ")}`}
                  className={`inline-flex max-w-[190px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    task.status === "running"
                      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                      : task.status === "succeeded"
                        ? "border-slate-200 bg-white text-slate-700"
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
                      {message.images?.length ? (
                        <div className={`flex flex-wrap gap-2 ${message.content ? "mb-2" : ""}`}>
                          {message.images.map((image, index) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={`${message.id}-image-${index}`}
                              src={image.dataUrl}
                              alt={image.name}
                              title={image.name}
                              className="max-h-48 max-w-full rounded-xl border border-white/25 object-contain sm:max-w-[260px]"
                            />
                          ))}
                        </div>
                      ) : null}
                      {message.content ? (
                        <div className="whitespace-pre-wrap break-words">{message.content}</div>
                      ) : null}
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

            {running || visibleEvents.length > 0 || tasks.length > 0 ? (
              <div className="mt-5">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    {t("Working Process")}
                  </span>
                  {running ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-600">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
                      {t("Live")}
                    </span>
                  ) : null}
                  {tasks.length > 0 ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                      {tasks.length === 1
                        ? t("1 worker")
                        : t("{count} workers", { count: tasks.length })}
                    </span>
                  ) : null}
                  {tasks.length > 0 ? (
                    <span
                      title={t("Single writer")}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                      {t("Serial execution")}
                    </span>
                  ) : null}
                </div>

                {(() => {
                  const taskIds = new Set(tasks.map((task) => task.id));
                  const leadEvents = visibleEvents.filter(
                    (event) => !event.taskId || !taskIds.has(asString(event.taskId)),
                  );
                  return (
                    <>
                      {leadEvents.length ? (
                        <div>
                          <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                            {t("Lead orchestration")}
                          </div>
                          <div className="flex flex-col gap-2">
                            {leadEvents.map((event) => renderEvent(event))}
                          </div>
                        </div>
                      ) : null}

                      {tasks.length ? (
                        <div className={leadEvents.length ? "mt-3" : undefined}>
                          <div className="mb-1.5 flex items-center gap-2 px-1">
                            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                              {t("Worker tasks")}
                            </span>
                          </div>
                          <div className="flex flex-col gap-2">
                            {tasks.map((task) => {
                              const laneEvents = visibleEvents.filter(
                                (event) =>
                                  event.taskId === task.id &&
                                  event.type !== "worker_started" &&
                                  event.type !== "worker_finished",
                              );
                              const statusTone =
                                task.status === "succeeded"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : task.status === "failed"
                                    ? "bg-red-50 text-red-700"
                                    : "bg-indigo-50 text-indigo-700";
                              const statusDot =
                                task.status === "succeeded"
                                  ? "bg-emerald-500"
                                  : task.status === "failed"
                                    ? "bg-red-500"
                                    : "animate-pulse bg-indigo-500";
                              const statusLabel =
                                task.status === "succeeded"
                                  ? t("Succeeded")
                                  : task.status === "failed"
                                    ? t("Failed")
                                    : t("Running");
                              const avatar =
                                Array.from(task.roleTitle.trim()).slice(0, 2).join("") ||
                                "W";
                              const waiting =
                                task.status === "running" &&
                                !laneEvents.length &&
                                !task.summary &&
                                !task.error;
                              return (
                                <div
                                  key={task.id}
                                  className={`overflow-hidden rounded-xl border bg-white shadow-sm ${
                                    task.status === "failed"
                                      ? "border-red-200"
                                      : "border-slate-200"
                                  }`}
                                >
                                  <div className="flex items-start gap-2.5 p-3">
                                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-[9px] font-black text-white">
                                      {avatar}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="truncate text-xs font-semibold text-slate-800">
                                          {task.roleTitle}
                                        </span>
                                        <span
                                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-semibold ${statusTone}`}
                                        >
                                          <span
                                            className={`h-1.5 w-1.5 rounded-full ${statusDot}`}
                                          />
                                          {statusLabel}
                                        </span>
                                        <span className="ml-auto text-[9px] text-slate-400">
                                          {task.capabilities.map((capability) => t(capability)).join(" · ")}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  {laneEvents.length || task.summary || task.error || waiting ? (
                                    <div className="border-t border-slate-100 px-3 py-2.5">
                                      {laneEvents.length ? (
                                        <div className="flex flex-col gap-2">
                                          {laneEvents.map((event) => renderEvent(event))}
                                        </div>
                                      ) : null}

                                      {waiting ? (
                                        <div className="flex items-center gap-2 py-0.5 text-[11px] text-slate-400">
                                          <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
                                          {t("Working…")}
                                        </div>
                                      ) : null}

                                      {task.summary ? (
                                        <details
                                          className="worker-summary mt-2"
                                          open={tasks.length <= 1 ? true : undefined}
                                        >
                                          <summary className="cursor-pointer text-[10px] font-semibold text-indigo-600">
                                            {t("Worker summary")}
                                          </summary>
                                          <div className="mt-2 max-h-48 overflow-y-auto rounded-lg bg-slate-50 p-2.5">
                                            <MarkdownLite text={task.summary} />
                                          </div>
                                        </details>
                                      ) : null}

                                      {task.error ? (
                                        <p className="mt-2 text-[11px] leading-5 text-red-700">
                                          {task.error}
                                        </p>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {running && visibleEvents.length === 0 && tasks.length === 0 ? (
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
                          {t("Lead is starting…")}
                        </div>
                      ) : null}
                    </>
                  );
                })()}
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
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const files = Array.from(event.dataTransfer.files).filter((file) =>
                  file.type.startsWith("image/"),
                );
                if (files.length) void addFiles(files);
              }}
              className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-indigo-300 focus-within:ring-2 focus-within:ring-indigo-100"
            >
              {attachments.length || attachmentError ? (
                <div className="mb-2 px-1">
                  {attachments.length ? (
                    <div className="flex flex-wrap gap-2">
                      {attachments.map((image, index) => (
                        <div key={`${image.name}-${index}`} className="relative">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={image.dataUrl}
                            alt={image.name}
                            title={image.name}
                            className="h-16 w-16 rounded-lg border border-slate-200 object-cover"
                          />
                          <button
                            type="button"
                            aria-label={t("Remove image")}
                            title={t("Remove image")}
                            onClick={() =>
                              setAttachments((previous) =>
                                previous.filter((_, itemIndex) => itemIndex !== index),
                              )
                            }
                            className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-[11px] font-bold text-white shadow hover:bg-slate-700"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {attachmentError ? (
                    <p className="mt-1 text-[11px] text-red-600">{attachmentError}</p>
                  ) : null}
                </div>
              ) : null}
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onPaste={(event) => {
                  const files = Array.from(event.clipboardData.files).filter((file) =>
                    file.type.startsWith("image/"),
                  );
                  if (files.length) {
                    event.preventDefault();
                    void addFiles(files);
                  }
                }}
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
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      event.target.value = "";
                      if (files.length) void addFiles(files);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={running || busy || attachments.length >= MAX_IMAGE_COUNT}
                    aria-label={t("Attach image")}
                    title={t("Attach image")}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <rect x="3" y="4" width="18" height="16" rx="2" />
                      <circle cx="8.5" cy="9.5" r="1.5" />
                      <path d="m21 15-5-5L5 20" />
                    </svg>
                    {t("Image")}
                  </button>
                  <span className="hidden truncate text-[10px] text-slate-400 sm:inline">
                    {t("Enter to send · Shift+Enter for a new line")}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={running || busy || (!input.trim() && attachments.length === 0)}
                  onClick={() => void sendMessage()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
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
                ["workflow", t("Workflow")],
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
              {selectedVersion && tab !== "workflow" ? (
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

          {tab === "workflow" ? <WorkflowCanvas projectId={projectId} /> : null}

          {tab === "code" ? (
            selectedVersion ? (
              <CodeViewer
                key={selectedVersion.id}
                html={selectedVersion.html}
                schema={selectedVersion.schemaSnapshot}
                projectName={project.name}
                versionNumber={selectedVersion.number}
                summary={selectedVersion.summary}
              />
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
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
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
