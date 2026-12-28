export const CAPABILITIES = ["read", "artifact", "schema", "app", "data"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type ColumnType = "text" | "integer" | "number" | "boolean" | "timestamp";
export type TableColumn = { name: string; type: ColumnType };
export type TableDef = { name: string; columns: TableColumn[] };
export type SchemaSnapshot = { tables: TableDef[] };

export const EMPTY_SCHEMA: SchemaSnapshot = { tables: [] };

export type ModelProfile = "fast" | "quality";

export type WorkerSpec = {
  roleTitle: string;
  objective: string;
  instructions: string;
  capabilities: Capability[];
  reason?: string;
  inputArtifactIds?: string[];
  includeCurrentApp?: boolean;
  modelProfile?: ModelProfile;
  /** "qa" = independent QA worker: adds acceptance tests only, does not edit app source or commit. */
  mode?: "build" | "qa";
};

export type Project = {
  id: string;
  name: string;
  schemaName: string;
  schemaSnapshot: SchemaSnapshot;
  schemaRevision: number;
  currentVersionId: string | null;
  publishedVersionId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProjectSummary = {
  id: string;
  name: string;
  currentVersionNumber: number | null;
  publishedVersionNumber: number | null;
  updatedAt: string;
};

export type MessageImage = {
  dataUrl: string;
  name: string;
  mime: string;
};

export type Message = {
  id: string;
  projectId: string;
  role: "user" | "assistant";
  content: string;
  images: MessageImage[];
  createdAt: string;
};

export type Version = {
  id: string;
  projectId: string;
  number: number;
  /** Built, self-contained HTML served to the preview iframe and public page. */
  html: string;
  /** Source files for React multi-file projects; null for legacy single-HTML versions. */
  files: Record<string, string> | null;
  schemaSnapshot: SchemaSnapshot;
  summary: string | null;
  parentVersionId: string | null;
  sourceRunId: string | null;
  createdAt: string;
};

export type Run = {
  id: string;
  projectId: string;
  status: string;
  inputMessageId: string | null;
  startedAt: string;
  finishedAt: string | null;
  usage: unknown;
  error: string | null;
};

export type AgentTask = {
  id: string;
  runId: string;
  projectId: string;
  taskIndex: number;
  roleTitle: string;
  capabilities: Capability[];
  workerSpec: WorkerSpec;
  status: string;
  result: unknown;
  usage: unknown;
  createdAt: string;
  finishedAt: string | null;
};

export type AgentEvent = {
  id: number;
  runId: string;
  projectId: string;
  taskId: string | null;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type Artifact = {
  id: string;
  projectId: string;
  runId: string | null;
  taskId: string | null;
  /** Agent-chosen type label (free-form; the platform does not define artifact kinds). */
  kind: string;
  /** Agent-chosen human title, if the registering agent provided one. */
  title?: string | null;
  content: string;
  createdAt: string;
};

export type ProjectState = {
  project: Project;
  messages: Message[];
  versions: Version[];
  tasks: AgentTask[];
  events: AgentEvent[];
  latestRunId: string | null;
  latestRun: Run | null;
};

export type WorkflowRun = {
  id: string;
  status: string;
  error: string | null;
  usage: unknown;
  startedAt: string;
  finishedAt: string | null;
  prompt: { content: string; images: MessageImage[] } | null;
  tasks: AgentTask[];
  events: AgentEvent[];
  artifacts: Artifact[];
  version: { id: string; number: number } | null;
  schemaRevision: number | null;
};
