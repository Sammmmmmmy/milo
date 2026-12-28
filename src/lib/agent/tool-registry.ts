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
  "list_files",
  "read_file",
  "search_files",
  "save_artifact",
  "commit_schema",
  "write_file",
  "edit_file",
  "delete_file",
  "check_app",
  "commit_version",
  "query_app_data",
] as const;

export type WorkerToolName = (typeof WORKER_TOOL_NAMES)[number];

export const LEAD_TOOL_NAMES = [
  "read_project_state",
  "read_artifact",
  "read_current_app",
  "list_files",
  "read_file",
  "search_files",
  "save_artifact",
  "commit_schema",
  "write_file",
  "edit_file",
  "delete_file",
  "check_app",
  "commit_version",
  "query_app_data",
  "plan_stage",
  "qa_stage",
  "spawn_worker",
] as const;

export type LeadToolName = (typeof LEAD_TOOL_NAMES)[number];
export type ToolName = WorkerToolName | "plan_stage" | "qa_stage" | "spawn_worker";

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
    description:
      "read the committed current version (React project files, or legacy single-file HTML for older apps)",
  },
  list_files: {
    capability: "read",
    label: "List files",
    description: "list client source files in the current workspace (paths and sizes)",
  },
  read_file: {
    capability: "read",
    label: "Read file",
    description: "read a file from the workspace; optional line range for large files",
  },
  search_files: {
    capability: "read",
    label: "Search files",
    description: "search workspace file contents (literal text or regex); returns path, line and snippet",
  },
  save_artifact: {
    capability: "artifact",
    label: "Register artifact",
    description:
      "register an intermediate artifact you produced (plan, requirements, report, research note, verification evidence, etc.). type = file type (markdown/json/text/code/html/csv; use markdown for prose/reports), name = human-readable artifact name in the user's language, content = full artifact. The Artifacts tab shows type + name; artifacts can be passed to workers via inputArtifactIds.",
  },
  commit_schema: {
    capability: "schema",
    label: "Commit schema",
    description: "make additive schema changes",
  },
  write_file: {
    capability: "app",
    label: "Write file",
    description:
      "create a new file or fully overwrite one in the workspace; use only for new files or complete rewrites",
  },
  edit_file: {
    capability: "app",
    label: "Edit file",
    description:
      "apply a targeted search-and-replace edit to an existing file; old_string must match exactly once",
  },
  delete_file: {
    capability: "app",
    label: "Delete file",
    description: "delete a file from the workspace",
  },
  check_app: {
    capability: "app",
    label: "Check app",
    description:
      "dry-run validation, esbuild build, generated project unit tests, 2048 direction + persistence acceptance and headless runtime smoke test; returns errors without creating a version",
  },
  commit_version: {
    capability: "app",
    label: "Commit version",
    description:
      "validate, build, run generated unit tests + direction/persistence acceptance + runtime smoke, and commit the workspace as an immutable version (does not publish the public link)",
  },
  query_app_data: {
    capability: "data",
    label: "Query app data",
    description: "read rows from the app's own persisted tables (read-only)",
  },
  plan_stage: {
    capability: null,
    label: "Plan stage",
    description:
      "run the independent requirements-analysis/solution-design stage; the Plan agent registers its own artifact (kind/title chosen by it) and returns it (optional, chosen by the Lead for new apps or ambiguous/substantial changes)",
  },
  qa_stage: {
    capability: null,
    label: "QA stage",
    description:
      "run the independent QA stage (DeepSeek quality, restricted tools): adds app/tests/qa-*.test.js and e2e/qa-*.json, registers its own QA report artifact, runs check_app, returns pass/fail findings and auto-commits QA tests on pass; may be targeted (bug fix) or full (new app)",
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
