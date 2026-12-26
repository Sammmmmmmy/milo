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
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useEffect, useState } from "react";
import MarkdownLite from "./MarkdownLite";
import { useLanguage } from "./LanguageProvider";
import type {
  AgentEvent,
  AgentTask,
  Artifact,
  WorkflowRun,
} from "@/lib/types";

const NODE_WIDTH = 320;
const ROW_Y = 280;
const CHAIN_STEP = 320;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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
        position={Position.Bottom}
        id="out"
        style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff" }}
      />
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-sm font-black text-white shadow-sm">
          L
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-bold text-slate-900">{t("Lead")}</span>
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[9px] font-semibold text-indigo-700">
              {t("Fixed orchestrator")}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {t("plans, delegates, reviews")}
          </div>
        </div>
        <StatusPill status={run.status} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-indigo-100/80 pt-3">
        {tools.length ? (
          tools.map((tool) => (
            <span
              key={tool}
              className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-600 ring-1 ring-indigo-100"
            >
              {t(tool)}
            </span>
          ))
        ) : (
          <span className="text-[10px] text-slate-400">
            {run.status === "running" ? t("Lead is planning…") : t("Answered directly")}
          </span>
        )}
        <span className="ml-auto text-[10px] font-semibold text-indigo-600">
          {workerLabel}
        </span>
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
        position={Position.Top}
        id="in"
        style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff" }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="out"
        style={{ width: 9, height: 9, background: "#6366f1", border: "2px solid #fff" }}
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
          <div className="mt-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] text-indigo-500">
            {t("Generated at runtime")}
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
        {summary ? (
          <span className="ml-auto text-indigo-500">{t("Click a node for details")}</span>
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
} as NodeTypes;

export default function WorkflowCanvas({ projectId }: { projectId: string }) {
  const { t } = useLanguage();
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pinnedRunId, setPinnedRunId] = useState<string | null>(null);
  const [inspectedNodeId, setInspectedNodeId] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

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

  const autoRun =
    runs.find((run) => run.status === "running") ??
    runs.find((run) => run.tasks.length > 0) ??
    runs[0] ??
    null;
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

    // Workers execute strictly one after another (single-writer runtime), so
    // the canvas renders a serial chain rather than parallel branches.
    const nextNodes: Node[] = [
      {
        id: leadId,
        type: "lead",
        position: { x: 0, y: 0 },
        data: { run, tools: runLeadTools, workerCount: runTasks.length },
        style: { width: NODE_WIDTH },
      },
      ...runTasks.map((task, index) => ({
        id: `worker-${task.id}`,
        type: "worker",
        position: {
          x: 0,
          y: ROW_Y + index * CHAIN_STEP,
        },
        data: {
          task,
          events: runEvents,
          artifacts: runArtifacts,
          runStatus: run.status,
        },
        style: { width: NODE_WIDTH },
      })),
    ];

    const nextEdges: Edge[] = runTasks.map((task, index) => ({
      id: `edge-${run.id}-${task.id}`,
      source:
        index === 0
          ? leadId
          : `worker-${runTasks[index - 1]?.id ?? task.id}`,
      target: `worker-${task.id}`,
      sourceHandle: "out",
      targetHandle: "in",
      type: "smoothstep",
      animated: run.status === "running",
      style: { stroke: "#a5b4fc", strokeWidth: 1.5 },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: "#818cf8",
        width: 14,
        height: 14,
      },
      label: index === 0 ? t("spawns") : t("Serial"),
      labelStyle: { fill: "#6366f1", fontSize: 9, fontWeight: 600 },
      labelBgStyle: { fill: "#eef2ff", stroke: "#c7d2fe", strokeWidth: 1 },
      labelBgPadding: [4, 2] as [number, number],
      labelBgBorderRadius: 4,
    }));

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
    inspectedNodeId === `lead-${selectedRun.id}`;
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
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <span className="grid h-5 w-5 place-items-center rounded-md bg-indigo-50 text-[10px] text-indigo-600">
            ↯
          </span>
          {t("Infinite canvas")}
        </span>
        <select
          aria-label={t("Runs")}
          value={selectValue}
          onChange={(event) => {
            const value = event.target.value;
            setPinnedRunId(value === "auto" ? null : value);
            setInspectedNodeId(null);
          }}
          className="max-w-[230px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 outline-none focus:border-indigo-300"
        >
          <option value="auto">{t("Auto follow latest")}</option>
          {runs.map((run, index) => (
            <option key={run.id} value={run.id}>
              {t("Run #{n}", { n: runs.length - index })} · {workerLabel(run.tasks.length)}
              {run.version ? ` · v${run.version.number}` : ""}
            </option>
          ))}
        </select>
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
        <span
          title={t("Serial execution")}
          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
          {t("Serial execution")} · {t("Single writer")}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadRuns("refresh")}
            disabled={refreshing}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
          >
            {refreshing ? t("Refreshing…") : t("Refresh")}
          </button>
          <Link
            href={`/projects/${projectId}/workflow`}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
          >
            {t("Full page")} ↗
          </Link>
        </span>
      </div>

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
          fitViewOptions={{ padding: 0.24, maxZoom: 1 }}
          minZoom={0.25}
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

        {selectedRun.status === "running" ? (
          <div className="pointer-events-none absolute left-3 top-3 z-10 hidden items-center gap-2 rounded-full border border-indigo-100 bg-white/90 px-3 py-1.5 text-[10px] font-medium text-indigo-700 shadow-sm backdrop-blur sm:flex">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
            {t("Run is still in progress. This page refreshes automatically.")}
          </div>
        ) : (
          <div className="pointer-events-none absolute left-3 top-3 z-10 hidden items-center gap-2 rounded-full border border-slate-200 bg-white/90 px-3 py-1.5 text-[10px] text-slate-500 shadow-sm backdrop-blur md:flex">
            {t("Drag to pan · scroll to zoom · click a node for details")}
          </div>
        )}

        {inspectedLead ? (
          <aside className="workflow-inspector absolute right-3 top-3 z-20 flex max-h-[calc(100%-1.5rem)] w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur">
            <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-3">
              <div className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-600 text-[10px] font-black text-white">
                L
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900">{t("Lead")}</div>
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
                  {t("Lead's final reply")}
                </div>
                <div className="mt-1.5">
                  {finalReply ? (
                    <MarkdownLite text={finalReply} />
                  ) : (
                    <p className="text-[10px] text-slate-400">
                      {selectedRun.status === "running"
                        ? t("Waiting for the Lead to reply…")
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
                        ? t("Waiting for the Lead to reply…")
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
