"use client";

import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useEffect, useRef, useState } from "react";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import type {
  AgentEvent,
  AgentTask,
  Artifact,
  WorkflowRun,
} from "@/lib/types";

const NODE_WIDTH = 320;
// Left-to-right layout: serial steps become columns; parallel workers in the
// same step stack vertically within their column.
const COLUMN_STEP = 400;
const PARALLEL_ROW_STEP = 340;
const END_WIDTH = 260;
// All handles sit at the same offset from a node's top, so nodes in the same
// row share one horizontal axis and straight edges stay perfectly horizontal.
const HANDLE_TOP = 40;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}


/** Dynamic orchestration stages emitted by the runtime as `workflow_stage` events. */
type WorkflowStageItem = {
  stage: string;
  status: string;
  round?: number;
  detail?: string;
};

const STAGE_LABEL_KEY: Record<string, string> = {
  plan: "Plan",
  build: "Build",
  qa: "Independent QA",
  fix: "Fix",
  finalize: "Finalize",
};

function stageTimeline(events: AgentEvent[]): WorkflowStageItem[] {
  const items: WorkflowStageItem[] = [];
  for (const event of events) {
    if (event.type !== "workflow_stage") continue;
    const payload = asRecord(event.payload);
    const stage = asString(payload.stage);
    if (!stage) continue;
    const status = asString(payload.status) || "started";
    const round = typeof payload.round === "number" ? payload.round : undefined;
    const detail = asString(payload.detail);
    const last = items[items.length - 1];
    if (last && last.stage === stage && last.round === round && status !== "started") {
      last.status = status;
      if (detail) last.detail = detail;
    } else if (status === "started" || !last || last.stage !== stage || last.round !== round) {
      items.push({ stage, status, round, detail: detail || undefined });
    }
  }
  return items;
}

function stageTone(status: string): { dot: string; chip: string } {
  if (status === "succeeded") return { dot: "bg-emerald-500", chip: "border-emerald-200 bg-emerald-50 text-emerald-700" };
  if (status === "failed") return { dot: "bg-rose-500", chip: "border-rose-200 bg-rose-50 text-rose-700" };
  if (status === "skipped") return { dot: "bg-slate-300", chip: "border-slate-200 bg-slate-50 text-slate-400" };
  return { dot: "bg-indigo-500 animate-pulse", chip: "border-indigo-200 bg-indigo-50 text-indigo-700" };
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
  return `${minutes}m ${Math.round(seconds % 60)}s`;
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

type WorkerGroup = {
  tasks: AgentTask[];
  parallel: boolean;
};

/**
 * Group workers by actual runtime overlap: a worker that starts before the
 * previous group finishes is part of the same parallel group. Writer workers
 * are serialized by the runtime, so they naturally land in separate groups.
 */
function groupWorkers(tasks: AgentTask[], events: AgentEvent[]): WorkerGroup[] {
  const started = new Map<string, number>();
  const finished = new Map<string, number>();
  for (const event of events) {
    if (!event.taskId) continue;
    if (event.type === "worker_started") started.set(event.taskId, event.seq);
    if (event.type === "worker_finished") finished.set(event.taskId, event.seq);
  }
  const farFuture = 1_000_000_000;
  const items = tasks.map((task, index) => {
    const hasStart = started.has(task.id);
    const start = started.get(task.id) ?? farFuture + index * 2;
    const end = finished.get(task.id) ?? (hasStart ? farFuture : start + 1);
    return { task, start, end, index };
  });
  items.sort((a, b) => (a.start === b.start ? a.index - b.index : a.start - b.start));

  const groups: Array<{ tasks: AgentTask[]; maxEnd: number }> = [];
  for (const item of items) {
    const current = groups[groups.length - 1];
    if (current && item.start < current.maxEnd) {
      current.tasks.push(item.task);
      current.maxEnd = Math.max(current.maxEnd, item.end);
    } else {
      groups.push({ tasks: [item.task], maxEnd: item.end });
    }
  }
  return groups.map((group) => ({ tasks: group.tasks, parallel: group.tasks.length > 1 }));
}

function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "W";
  return Array.from(trimmed).slice(0, 2).join("");
}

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

function StatusPill({ status }: { status: string }) {
  const { t } = useLanguage();
  const tone = statusTone(status);
  const label =
    status === "succeeded"
      ? t("Succeeded")
      : status === "failed"
        ? t("Failed")
        : status === "running"
          ? t("Running")
          : status;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone.badge}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${tone.dot} ${
          status === "running" ? "animate-pulse" : ""
        }`}
      />
      {label}
    </span>
  );
}

function LeadNode({ data, selected }: NodeProps) {
  const { t } = useLanguage();
  const run = data.run as WorkflowRun;
  const tools = (data.tools as string[]) ?? [];
  const workerCount = Number(data.workerCount ?? 0);
  const workerLabel =
    workerCount === 0
      ? t("Direct")
      : workerCount === 1
        ? t("1 worker")
        : t("{count} workers", { count: workerCount });
  return (
    <div
      className={`w-full rounded-2xl border-2 bg-gradient-to-br from-indigo-50 via-white to-violet-50 p-4 shadow-md transition ${
        selected ? "border-indigo-400 ring-2 ring-indigo-200" : "border-indigo-200"
      }`}
    >
      <Handle
        type="source"
        position={Position.Right}
        id="out"
style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff", top: HANDLE_TOP }}
      />
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-sm font-black text-white shadow-sm">
          L
        </div>
        <div className="min-w-0 flex-1">
          <span className="text-sm font-bold text-slate-900">{t("Milo")}</span>
        </div>
        <StatusPill status={run.status} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-indigo-100/80 pt-3">
        {tools.map((tool) => (
          <span
            key={tool}
            className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-600 ring-1 ring-indigo-100"
          >
            {t(tool)}
          </span>
        ))}
        <span className="ml-auto text-[10px] font-semibold text-indigo-600">
          {workerLabel}
        </span>
      </div>
    </div>
  );
}

function EndNode({ data, selected }: NodeProps) {
  const { t } = useLanguage();
  const run = data.run as WorkflowRun;
  const finalReply = asString(data.finalReply);
  const versionNumber = typeof run.version?.number === "number" ? run.version.number : null;
  const running = run.status === "running";
  const failed = run.status === "failed";
  const duration = durationSeconds(run.startedAt, run.finishedAt);
  const tone = failed
    ? "bg-red-50 text-red-600"
    : running
      ? "bg-amber-50 text-amber-600"
      : "bg-emerald-50 text-emerald-600";
  const subtitle = failed
    ? t("Run failed")
    : running
      ? t("Waiting for Milo to finish…")
      : versionNumber != null
        ? t("Final version v{n}", { n: versionNumber })
        : finalReply
          ? t("Final reply")
          : t("Done");

  return (
    <div
      className={`w-full rounded-2xl border-2 bg-white p-3.5 shadow-md transition ${
        selected ? "border-indigo-400 ring-2 ring-indigo-200" : "border-slate-200"
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        id="in"
style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff", top: HANDLE_TOP }}
      />
      <div className="flex items-center gap-2.5">
        <div
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[13px] font-black ${tone}`}
        >
          {failed ? "×" : running ? "…" : "✓"}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-bold text-slate-900">{t("End")}</span>
            <StatusPill status={run.status} />
            {duration != null ? (
              <span className="ml-auto shrink-0 text-[9px] text-slate-400">
                {formatDuration(duration)}
              </span>
            ) : null}
          </div>
          <div className="mt-1 truncate text-[10px] text-slate-500">{subtitle}</div>
        </div>
      </div>
    </div>
  );
}

function WorkerNode({ data, selected }: NodeProps) {
  const { t } = useLanguage();
  const task = data.task as AgentTask;
  const events = (data.events as AgentEvent[]) ?? [];
  const artifacts = (data.artifacts as Artifact[]) ?? [];
  const tools = taskTools(task.id, events);
  const result = asRecord(task.result);
  const summary = asString(result.summary);
  const error = asString(result.error);
  const steps = typeof result.steps === "number" ? result.steps : null;
  const resultVersion = asRecord(result.version);
  const versionNumber =
    typeof resultVersion.number === "number" ? resultVersion.number : null;
  const duration = durationSeconds(task.createdAt, task.finishedAt);
  const objective = task.workerSpec?.objective ?? "";

  return (
    <div
      className={`w-full rounded-2xl border-2 bg-white p-4 shadow-md transition ${
        selected ? "border-indigo-400 ring-2 ring-indigo-200" : "border-slate-200"
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        id="in"
style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff", top: HANDLE_TOP }}
      />
      <Handle
        type="source"
        position={Position.Right}
        id="out"
style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff", top: HANDLE_TOP }}
      />
      <div className="flex items-start gap-2.5">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-[10px] font-black text-white shadow-sm">
          {initials(task.roleTitle)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-1.5">
            <h3 className="text-[13px] font-bold leading-5 text-slate-900">
              {task.roleTitle}
            </h3>
            <StatusPill status={task.status} />
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1">
        {task.capabilities.map((capability) => (
          <span
            key={capability}
            className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600"
          >
            {t(capability)}
          </span>
        ))}
      </div>

      {objective ? (
        <p
          title={objective}
          className="mt-2.5 line-clamp-2 text-[10px] leading-4 text-slate-500"
        >
          {objective}
        </p>
      ) : null}

      <div className="mt-2.5 flex flex-wrap gap-1">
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
          <span className="text-[9px] text-slate-400">
            {task.status === "running" ? t("No tool calls yet") : t("No tool calls")}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-slate-100 pt-2.5 text-[9px] text-slate-400">
        <span>{duration != null ? formatDuration(duration) : t("Running")}</span>
        {steps != null ? <span>{t("{count} steps", { count: steps })}</span> : null}
        {artifacts.length ? (
          <span className="text-indigo-500">
            {artifacts.length} {t("Artifacts")}
          </span>
        ) : null}
        {versionNumber != null ? (
          <span className="font-semibold text-indigo-600">v{versionNumber}</span>
        ) : null}
      </div>

      {error ? (
        <p className="mt-2 line-clamp-2 text-[9px] leading-4 text-red-600">{error}</p>
      ) : null}
    </div>
  );
}

const nodeTypes = {
  lead: LeadNode,
  worker: WorkerNode,
  end: EndNode,
} as NodeTypes;

export default function WorkflowCanvas({ projectId }: { projectId: string }) {
  const { t } = useLanguage();
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pinnedRunId, setPinnedRunId] = useState<string | null>(null);
  const [inspectedNodeId, setInspectedNodeId] = useState<string | null>(null);
  const [runMenuOpen, setRunMenuOpen] = useState(false);
  const runMenuRef = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const flowRef = useRef<ReactFlowInstance | null>(null);
  const fitToView = (duration = 0) => {
    // @xyflow/react expects padding as pixels or a percentage string here,
    // NOT a 0–1 fraction (0.24 would become 0px and let nodes clip at edges).
    flowRef.current?.fitView({ padding: "6%", maxZoom: 1, duration });
  };

  async function loadRuns(mode: "initial" | "refresh" | "silent"): Promise<void> {
    if (mode === "initial") setLoading(true);
    if (mode === "refresh") setRefreshing(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/workflow`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("load failed");
      const payload = (await response.json()) as { runs?: WorkflowRun[] };
      if (Array.isArray(payload.runs)) {
        setRuns(payload.runs);
        setLoadError(false);
      }
    } catch {
      if (mode !== "silent") setLoadError(true);
    } finally {
      if (mode === "initial") setLoading(false);
      if (mode === "refresh") setRefreshing(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    const tick = async (mode: "initial" | "silent") => {
      if (mode === "initial") setLoading(true);
      try {
        const response = await fetch(`/api/projects/${projectId}/workflow`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("load failed");
        const payload = (await response.json()) as { runs?: WorkflowRun[] };
        if (!cancelled && Array.isArray(payload.runs)) {
          setRuns(payload.runs);
          setLoadError(false);
        }
      } catch {
        if (!cancelled && mode === "initial") setLoadError(true);
      } finally {
        if (!cancelled && mode === "initial") setLoading(false);
      }
    };
    void tick("initial");
    const timer = window.setInterval(() => void tick("silent"), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [projectId]);

  // Auto-follow always tracks the latest run, including direct edits / Q&A
  // that create zero workers (Milo -> End). Earlier versions preferred the
  // latest run with tasks, which silently skipped newer direct runs.
  const autoRun = runs[0] ?? null;
  const selectedRun =
    (pinnedRunId ? runs.find((run) => run.id === pinnedRunId) : null) ?? autoRun;
  const selectedIndex = selectedRun
    ? runs.findIndex((run) => run.id === selectedRun.id)
    : -1;
  const selectedRunNumber = selectedIndex >= 0 ? runs.length - selectedIndex : null;
  const tasks = selectedRun?.tasks ?? [];
  const events = selectedRun?.events ?? [];
  const artifacts = selectedRun?.artifacts ?? [];
  const anyRunning = runs.some((run) => run.status === "running");
  const leadTools = Array.from(
    new Set(
      events
        .filter((event) => event.type === "lead_tool")
        .map((event) => asString(event.payload.toolName))
        .filter(Boolean),
    ),
  );
  const selectValue =
    pinnedRunId && runs.some((run) => run.id === pinnedRunId) ? pinnedRunId : "auto";

  useEffect(() => {
    setInspectedNodeId(null);
  }, [selectedRun?.id]);

  useEffect(() => {
    if (!runMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof HTMLElement && !runMenuRef.current?.contains(event.target)) {
        setRunMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRunMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [runMenuOpen]);

  useEffect(() => {
    if (!selectedRun) {
      setNodes([]);
      setEdges([]);
      return;
    }
    const run = selectedRun;
    const runTasks = run.tasks;
    const runEvents = run.events;
    const runArtifacts = run.artifacts;
    const runLeadTools = Array.from(
      new Set(
        runEvents
          .filter((event) => event.type === "lead_tool")
          .map((event) => asString(event.payload.toolName))
          .filter(Boolean),
      ),
    );
    const leadId = `lead-${run.id}`;

    // Layout by actual concurrency: read-only workers may overlap and are
    // placed side by side under Milo; writer workers stay in serial rows.
    const groups = groupWorkers(runTasks, runEvents);
    const groupByTask = new Map<string, WorkerGroup>();
    for (const group of groups) {
      for (const task of group.tasks) groupByTask.set(task.id, group);
    }

    const finalReplyEvent = [...runEvents]
      .reverse()
      .find((event) => event.type === "assistant_message");
    const finalReply = finalReplyEvent ? asString(finalReplyEvent.payload.content) : "";
    const endId = `end-${run.id}`;
    const endNode: Node = {
      id: endId,
      type: "end",
      position: {
        // After all serial columns, vertically centered on the main row.
        x: COLUMN_STEP * (groups.length + 1),
        y: 0,
      },
      data: { run, finalReply },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      style: { width: END_WIDTH },
    };

    const workerNodes: Node[] = [];
    groups.forEach((group, groupIndex) => {
      const count = group.tasks.length;
      group.tasks.forEach((task, index) => {
        workerNodes.push({
          id: `worker-${task.id}`,
          type: "worker",
          position: {
            // Serial groups advance left→right; parallel workers in the same
            // group share a column and stack vertically around the main row.
            x: COLUMN_STEP * (groupIndex + 1),
            y: (index - (count - 1) / 2) * PARALLEL_ROW_STEP,
          },
          data: {
            task,
            events: runEvents,
            artifacts: runArtifacts,
            runStatus: run.status,
          },
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
          style: { width: NODE_WIDTH },
        });
      });
    });

    const nextNodes: Node[] = [
      {
        id: leadId,
        type: "lead",
        position: { x: 0, y: 0 },
        data: {
          run,
          tools: runLeadTools,
          workerCount: runTasks.length,
        },
        sourcePosition: Position.Right,
        style: { width: NODE_WIDTH },
      },
      ...workerNodes,
      endNode,
    ];

    const nextEdges: Edge[] = [];
    groups.forEach((group, groupIndex) => {
      const previousGroup = groups[groupIndex - 1];
      const sources =
        groupIndex === 0
          ? [{ id: leadId }]
          : (previousGroup?.tasks ?? []).map((task) => ({ id: `worker-${task.id}` }));
      // Topology speaks for itself: serial groups advance left→right, and
      // parallel workers in the same group stack vertically in one column;
      // every edge from Milo is a spawn (创建), edges between groups are 串行.
      const label = groupIndex === 0 ? t("spawns") : t("Serial");
      for (const source of sources) {
        for (const task of group.tasks) {
          nextEdges.push({
            id: `edge-${run.id}-${source.id}-${task.id}`,
            source: source.id,
            target: `worker-${task.id}`,
            sourceHandle: "out",
            targetHandle: "in",
            type: "straight",
            animated: run.status === "running",
            style: { stroke: "#a5b4fc", strokeWidth: 1.5 },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: "#818cf8",
              width: 14,
              height: 14,
            },
            label,
            labelStyle: { fill: "#6366f1", fontSize: 9, fontWeight: 600 },
            labelBgStyle: { fill: "#eef2ff", stroke: "#c7d2fe", strokeWidth: 1 },
            labelBgPadding: [4, 2] as [number, number],
            labelBgBorderRadius: 4,
          });
        }
      }
    });

    const endLabel = run.status === "failed" ? t("Failed") : t("Done");
    const lastGroup = groups[groups.length - 1];
    const endSources =
      lastGroup && lastGroup.tasks.length
        ? lastGroup.tasks.map((task) => ({ id: `worker-${task.id}` }))
        : [{ id: leadId }];
    for (const source of endSources) {
      nextEdges.push({
        id: `edge-${run.id}-${source.id}-end`,
        source: source.id,
        target: endId,
        sourceHandle: "out",
        targetHandle: "in",
        type: "straight",
        animated: run.status === "running",
        style: { stroke: "#a5b4fc", strokeWidth: 1.5 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: "#818cf8",
          width: 14,
          height: 14,
        },
        label: endLabel,
        labelStyle: { fill: "#6366f1", fontSize: 9, fontWeight: 600 },
        labelBgStyle: { fill: "#eef2ff", stroke: "#c7d2fe", strokeWidth: 1 },
        labelBgPadding: [4, 2] as [number, number],
        labelBgBorderRadius: 4,
      });
    }

    setNodes((previous) => {
      const previousById = new Map(previous.map((node) => [node.id, node]));
      return nextNodes.map((node) => {
        const existing = previousById.get(node.id);
        return existing
          ? {
              ...node,
              position: existing.position,
              selected: existing.selected,
              dragging: existing.dragging,
            }
          : node;
      });
    });
    setEdges(nextEdges);
  }, [selectedRun, t, setNodes, setEdges]);

  const inspectedWorker = inspectedNodeId
    ? tasks.find((task) => `worker-${task.id}` === inspectedNodeId)
    : null;
  const inspectedLead =
    inspectedNodeId !== null &&
    selectedRun !== null &&
    (inspectedNodeId === `lead-${selectedRun.id}` ||
      inspectedNodeId === `end-${selectedRun.id}`);
  const inspectedWorkerEvents = inspectedWorker ? events : [];
  const inspectedWorkerTools = inspectedWorker
    ? taskTools(inspectedWorker.id, inspectedWorkerEvents)
    : [];
  const inspectedWorkerArtifacts = inspectedWorker
    ? artifacts.filter((artifact) => artifact.taskId === inspectedWorker.id)
    : [];
  const inspectedResult = inspectedWorker ? asRecord(inspectedWorker.result) : {};
  const finalReplyEvent = [...events]
    .reverse()
    .find((event) => event.type === "assistant_message");
  const finalReply = finalReplyEvent ? asString(finalReplyEvent.payload.content) : "";
  const stageItems = stageTimeline(events);

  function workerLabel(count: number): string {
    if (count === 0) return t("Direct");
    if (count === 1) return t("1 worker");
    return t("{count} workers", { count });
  }

  if (loading && runs.length === 0) {
    return (
      <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-3 bg-white">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" />
        <span className="text-xs text-slate-500">{t("Workflow is loading…")}</span>
      </div>
    );
  }

  if (loadError && runs.length === 0) {
    return (
      <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-3 bg-white px-6 text-center">
        <div className="text-sm font-semibold text-slate-800">
          {t("Could not load workflow")}
        </div>
        <button
          type="button"
          onClick={() => void loadRuns("initial")}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          {t("Retry")}
        </button>
      </div>
    );
  }

  if (!selectedRun) {
    return (
      <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-2 bg-white px-6 text-center">
        <div className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-xl">
          ↯
        </div>
        <div className="text-sm font-semibold text-slate-800">
          {t("No runs yet. Start a chat to see the dynamic workflow.")}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-slate-200 bg-white px-3 py-2">
        <div ref={runMenuRef} className="relative">
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={runMenuOpen}
            onClick={() => setRunMenuOpen((previous) => !previous)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${statusTone(selectedRun.status).dot} ${
                selectedRun.status === "running" ? "animate-pulse" : ""
              }`}
            />
            {selectValue === "auto"
              ? t("Auto follow latest")
              : t("Run #{n}", { n: selectedRunNumber ?? "?" })}
            <svg
              viewBox="0 0 24 24"
              aria-hidden
              className={`h-3 w-3 text-slate-400 transition ${runMenuOpen ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {runMenuOpen ? (
            <div
              role="listbox"
              className="absolute left-0 top-full z-40 mt-1.5 max-h-72 w-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl"
            >
              <button
                type="button"
                role="option"
                aria-selected={selectValue === "auto"}
                onClick={() => {
                  setPinnedRunId(null);
                  setInspectedNodeId(null);
                  setRunMenuOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition ${
                  selectValue === "auto"
                    ? "bg-indigo-50 font-semibold text-indigo-700"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <span className="grid h-4 w-4 place-items-center rounded-full bg-indigo-50 text-[9px] text-indigo-600">
                  ↯
                </span>
                {t("Auto follow latest")}
                {selectValue === "auto" ? (
                  <span className="ml-auto text-[10px] text-indigo-600">✓</span>
                ) : null}
              </button>
              {runs.map((run, index) => {
                const active = selectValue === run.id;
                const tone = statusTone(run.status);
                return (
                  <button
                    key={run.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      setPinnedRunId(run.id);
                      setInspectedNodeId(null);
                      setRunMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition ${
                      active
                        ? "bg-indigo-50 font-semibold text-indigo-700"
                        : "text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot} ${
                        run.status === "running" ? "animate-pulse" : ""
                      }`}
                    />
                    <span>{t("Run #{n}", { n: runs.length - index })}</span>
                    {run.version ? (
                      <span className="ml-auto rounded-md bg-indigo-50 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-600 ring-1 ring-indigo-100">
                        v{run.version.number}
                      </span>
                    ) : null}
                    {active ? <span className="text-[10px] text-indigo-600">✓</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        <StatusPill status={selectedRun.status} />
        {anyRunning ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-600">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
            {t("Live")}
          </span>
        ) : null}
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
          {workerLabel(tasks.length)}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => fitToView(180)}
            title={t("Fit view")}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
          >
            <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
            {t("Fit view")}
          </button>
          <button
            type="button"
            onClick={() => void loadRuns("refresh")}
            disabled={refreshing}
            title={t("Refresh")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M21 12a9 9 0 1 1-2.6-6.4" />
              <path d="M21 3v6h-6" />
            </svg>
            {refreshing ? t("Refreshing…") : t("Refresh")}
          </button>
        </span>
      </div>

      {stageItems.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-2">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            {t("Orchestration stages")}
          </span>
          {stageItems.map((item, index) => {
            const tone = stageTone(item.status);
            return (
              <span key={`${item.stage}-${item.round ?? 0}-${index}`} className="inline-flex items-center gap-1">
                {index > 0 ? <span className="px-0.5 text-[10px] text-slate-300">→</span> : null}
                <span
                  title={item.detail}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tone.chip}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
                  {t(STAGE_LABEL_KEY[item.stage] ?? item.stage)}
                  {item.round && item.round > 1 ? ` · R${item.round}` : ""}
                  {item.status === "skipped" ? ` · ${t("Skipped")}` : ""}
                  {item.status === "failed" ? ` · ${t("Failed")}` : ""}
                </span>
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1 bg-[#f8fafc]">
        <ReactFlow
          key={`${selectedRun.id}-${tasks.length}-${nodes.length}`}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_event, node) => setInspectedNodeId(node.id)}
          onPaneClick={() => setInspectedNodeId(null)}
          fitView
          fitViewOptions={{ padding: "6%", maxZoom: 1 }}
          onInit={(instance) => {
            flowRef.current = instance;
            window.setTimeout(() => fitToView(0), 80);
          }}
          minZoom={0.2}
          maxZoom={1.8}
          nodesConnectable={false}
          elementsSelectable
          attributionPosition="bottom-center"
          className="workflow-canvas"
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={18}
            size={1.2}
            color="#cbd5e1"
          />
          <Controls
            position="bottom-left"
            showInteractive={false}
            className="!rounded-xl !border !border-slate-200 !bg-white !shadow-md"
          />
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            maskColor="rgba(241, 245, 249, 0.72)"
            nodeColor={(node) => (node.type === "lead" ? "#6366f1" : "#a78bfa")}
            style={{
              width: 150,
              height: 96,
              borderRadius: 12,
              border: "1px solid #e2e8f0",
              background: "#ffffff",
            }}
          />
        </ReactFlow>

        {inspectedLead ? (
          <aside className="workflow-inspector absolute right-3 top-3 z-20 flex max-h-[calc(100%-1.5rem)] w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
            <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-3">
              <div className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-600 text-[10px] font-black text-white">
                L
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900">{t("Milo")}</div>
                <div className="text-[9px] text-slate-400">{t("Node details")}</div>
              </div>
              <StatusPill status={selectedRun.status} />
              <button
                type="button"
                aria-label={t("Close")}
                title={t("Close")}
                onClick={() => setInspectedNodeId(null)}
                className="grid h-6 w-6 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                ×
              </button>
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-3.5 text-[11px] leading-5 text-slate-600">
              {selectedRun.prompt?.content?.trim() ? (
                <div className="mb-3">
                  <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                    {t("Prompt")}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">
                    {selectedRun.prompt.content}
                  </p>
                </div>
              ) : null}
              <div>
                <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  {t("Tools")}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {leadTools.length ? (
                    leadTools.map((tool) => (
                      <span
                        key={tool}
                        className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[9px] text-indigo-700 ring-1 ring-indigo-100"
                      >
                        {t(tool)}
                      </span>
                    ))
                  ) : (
                    <span className="text-[10px] text-slate-400">
                      {t("Answered directly")}
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  {t("Milo's final reply")}
                </div>
                <div className="mt-1.5">
                  {finalReply ? (
                    <MarkdownLite text={finalReply} />
                  ) : (
                    <p className="text-[10px] text-slate-400">
                      {selectedRun.status === "running"
                        ? t("Waiting for Milo to reply…")
                        : t("No final reply.")}
                    </p>
                  )}
                </div>
              </div>
              {selectedRun.error ? (
                <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-[10px] text-red-700">
                  {selectedRun.error}
                </p>
              ) : null}
            </div>
          </aside>
        ) : null}

        {inspectedWorker ? (
          <aside className="workflow-inspector absolute right-3 top-3 z-20 flex max-h-[calc(100%-1.5rem)] w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
            <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-3">
              <div className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-[10px] font-black text-white">
                {initials(inspectedWorker.roleTitle)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-bold text-slate-900">
                  {inspectedWorker.roleTitle}
                </div>
                <div className="text-[9px] text-slate-400">{t("Node details")}</div>
              </div>
              <StatusPill status={inspectedWorker.status} />
              <button
                type="button"
                aria-label={t("Close")}
                title={t("Close")}
                onClick={() => setInspectedNodeId(null)}
                className="grid h-6 w-6 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                ×
              </button>
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-3.5 text-[11px] leading-5 text-slate-600">
              <div className="flex flex-wrap gap-1">
                {inspectedWorker.capabilities.map((capability) => (
                  <span
                    key={capability}
                    className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600"
                  >
                    {t(capability)}
                  </span>
                ))}
              </div>
              <div className="mt-3">
                <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  {t("Objective")}
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">
                  {inspectedWorker.workerSpec?.objective ?? "—"}
                </p>
              </div>
              <div className="mt-3">
                <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  {t("Tools")}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {inspectedWorkerTools.length ? (
                    inspectedWorkerTools.map((tool) => (
                      <span
                        key={tool}
                        className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[9px] text-indigo-700 ring-1 ring-indigo-100"
                      >
                        {t(tool)}
                      </span>
                    ))
                  ) : (
                    <span className="text-[10px] text-slate-400">
                      {t("No tool calls")}
                    </span>
                  )}
                </div>
              </div>
              {inspectedWorkerArtifacts.length ? (
                <div className="mt-3">
                  <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                    {t("Artifacts")}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {inspectedWorkerArtifacts.map((artifact) => (
                      <span
                        key={artifact.id}
                        className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-700 ring-1 ring-indigo-100"
                      >
                        {t(artifact.kind)}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="mt-3 border-t border-slate-100 pt-3">
                <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  {t("Worker summary")}
                </div>
                <div className="mt-1.5">
                  {asString(inspectedResult.summary) ? (
                    <MarkdownLite text={asString(inspectedResult.summary)} />
                  ) : (
                    <p className="text-[10px] text-slate-400">
                      {inspectedWorker.status === "running"
                        ? t("Waiting for Milo to reply…")
                        : inspectedWorker.status === "running"
                          ? t("Waiting for the worker…")
                          : t("No summary yet.")}
                    </p>
                  )}
                </div>
              </div>
              {asString(inspectedResult.error) ? (
                <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-[10px] text-red-700">
                  {asString(inspectedResult.error)}
                </p>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
