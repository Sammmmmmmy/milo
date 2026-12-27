import type { Capability } from "../types";

/**
 * Single source of truth for tool allowlists.
 *
 * - Worker tool access is derived from capabilities (least privilege).
 * - Milo (main conversation agent) uses LEAD_TOOL_NAMES (player-coach:
 *   full read/write/artifact tools + orchestration).
 * - Worker tools can never include spawn_worker (depth 1).
 */
type ToolMeta = {
  capability: Capability | null;
  label: string;
  description: string;
};

export const WORKER_TOOL_NAMES = [
  "read_project_state",
  "read_artifact",
  "read_current_app",
  "save_artifact",
  "commit_schema",
  "write_app",
  "query_app_data",
] as const;

export type WorkerToolName = (typeof WORKER_TOOL_NAMES)[number];

export const LEAD_TOOL_NAMES = [
  "read_project_state",
  "read_artifact",
  "read_current_app",
  "save_artifact",
  "commit_schema",
  "write_app",
  "query_app_data",
  "spawn_worker",
] as const;

export type LeadToolName = (typeof LEAD_TOOL_NAMES)[number];
export type ToolName = WorkerToolName | "spawn_worker";

export const TOOL_REGISTRY: Record<ToolName, ToolMeta> = {
  read_project_state: {
    capability: "read",
    label: "Read project state",
    description: "current schema/version metadata",
  },
  read_artifact: {
    capability: "read",
    label: "Read artifact",
    description: "read an artifact produced by a worker",
  },
  read_current_app: {
    capability: "read",
    label: "Read current app",
    description: "read the current app's complete HTML",
  },
  save_artifact: {
    capability: "artifact",
    label: "Save artifact",
    description: "save a deliverable artifact (requirements, design, analysis) for the Lead and other workers",
  },
  commit_schema: {
    capability: "schema",
    label: "Commit schema",
    description: "make additive schema changes",
  },
  write_app: {
    capability: "app",
    label: "Write app",
    description: "validate and submit the complete single-file HTML; creates a new version",
  },
  query_app_data: {
    capability: "data",
    label: "Query app data",
    description: "read rows from the app's own persisted tables (read-only)",
  },
  spawn_worker: {
    capability: null,
    label: "Create worker",
    description:
      "create a fresh worker agent with a generated role, objective, instructions and capabilities",
  },
};

const byCapability = (capability: Capability): WorkerToolName[] =>
  WORKER_TOOL_NAMES.filter((name) => TOOL_REGISTRY[name].capability === capability);

export const CAPABILITY_TOOLS: Record<Capability, readonly WorkerToolName[]> = {
  read: byCapability("read"),
  artifact: byCapability("artifact"),
  schema: byCapability("schema"),
  app: byCapability("app"),
  data: byCapability("data"),
};

/** Resolve the least-privilege worker tool allowlist from capabilities (stable order, no duplicates). */
export function toolsForCapabilities(capabilities: readonly Capability[]): WorkerToolName[] {
  const granted = new Set(capabilities);
  return WORKER_TOOL_NAMES.filter((name) => {
    const capability = TOOL_REGISTRY[name].capability;
    return capability !== null && granted.has(capability);
  });
}

export function isWorkerToolName(value: string): value is WorkerToolName {
  return (WORKER_TOOL_NAMES as readonly string[]).includes(value);
}

/** Human-readable tool list used in prompts and docs. */
export function describeTools(names: readonly ToolName[]): string {
  return names.map((name) => `- ${name}: ${TOOL_REGISTRY[name].description}`).join("\n");
}
