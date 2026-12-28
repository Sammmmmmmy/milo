import { randomBytes, randomUUID } from "node:crypto";
import { dbQuery, toIso, withTransaction } from "./db";
import {
  buildStatements,
  normalizeSchema,
  schemaInputSchema,
} from "./schema";
import type {
  AgentEvent,
  AgentTask,
  Artifact,
  Capability,
  Message,
  MessageImage,
  Project,
  ProjectState,
  ProjectSummary,
  Run,
  SchemaSnapshot,
  Version,
  WorkerSpec,
  WorkflowRun,
} from "./types";

type DbDate = Date | string;

export type CommitSchemaResult = {
  ok: boolean;
  errors?: string[];
  schema?: SchemaSnapshot;
  schemaRevision?: number;
  statements?: string[];
};

interface ProjectDbRow {
  id: string;
  name: string;
  schemaName: string;
  schemaSnapshot: SchemaSnapshot;
  schemaRevision: number;
  currentVersionId: string | null;
  publishedVersionId: string | null;
  createdAt: DbDate;
  updatedAt: DbDate;
}

const PROJECT_COLUMNS = `p.id, p.name, p.schema_name as "schemaName", p.schema_snapshot as "schemaSnapshot",
  p.schema_revision as "schemaRevision", p.current_version_id as "currentVersionId",
  p.published_version_id as "publishedVersionId", p.created_at as "createdAt", p.updated_at as "updatedAt"`;

function mapProject(row: ProjectDbRow): Project {
  return {
    id: row.id,
    name: row.name,
    schemaName: row.schemaName,
    schemaSnapshot: row.schemaSnapshot ?? { tables: [] },
    schemaRevision: row.schemaRevision,
    currentVersionId: row.currentVersionId,
    publishedVersionId: row.publishedVersionId,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

function parseMessageImages(value: unknown): MessageImage[] {
  if (!Array.isArray(value)) return [];
  const images: MessageImage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    const dataUrl = typeof candidate.dataUrl === "string" ? candidate.dataUrl : "";
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(dataUrl)) continue;
    images.push({
      dataUrl,
      name: typeof candidate.name === "string" ? candidate.name.slice(0, 160) : "image",
      mime: typeof candidate.mime === "string" ? candidate.mime : "image/png",
    });
  }
  return images.slice(0, 4);
}

function mapMessage(row: Record<string, unknown>): Message {
  return {
    id: String(row.id),
    projectId: String(row.projectId),
    role: row.role === "assistant" ? "assistant" : "user",
    content: String(row.content),
    images: parseMessageImages(row.images),
    createdAt: toIso(row.createdAt),
  };
}

function mapVersion(row: Record<string, unknown>): Version {
  return {
    id: String(row.id),
    projectId: String(row.projectId),
    number: Number(row.number),
    html: String(row.html),
    files:
      row.files && typeof row.files === "object" && !Array.isArray(row.files)
        ? (row.files as Record<string, string>)
        : null,
    schemaSnapshot: (row.schemaSnapshot as SchemaSnapshot) ?? { tables: [] },
    summary: row.summary == null ? null : String(row.summary),
    parentVersionId: row.parentVersionId == null ? null : String(row.parentVersionId),
    sourceRunId: row.sourceRunId == null ? null : String(row.sourceRunId),
    createdAt: toIso(row.createdAt),
  };
}

function mapTask(row: Record<string, unknown>): AgentTask {
  return {
    id: String(row.id),
    runId: String(row.runId),
    projectId: String(row.projectId),
    taskIndex: Number(row.taskIndex),
    roleTitle: String(row.roleTitle),
    capabilities: (row.capabilities as Capability[]) ?? [],
    workerSpec: row.workerSpec as WorkerSpec,
    status: String(row.status),
    result: row.result ?? null,
    usage: row.usage ?? null,
    createdAt: toIso(row.createdAt),
    finishedAt: row.finishedAt == null ? null : toIso(row.finishedAt),
  };
}

function mapRun(row: Record<string, unknown>): Run {
  return {
    id: String(row.id),
    projectId: String(row.projectId),
    status: String(row.status),
    inputMessageId: row.inputMessageId == null ? null : String(row.inputMessageId),
    startedAt: toIso(row.startedAt),
    finishedAt: row.finishedAt == null ? null : toIso(row.finishedAt),
    usage: row.usage ?? null,
    error: row.error == null ? null : String(row.error),
  };
}

function mapEvent(row: Record<string, unknown>): AgentEvent {
  return {
    id: Number(row.id),
    runId: String(row.runId),
    projectId: String(row.projectId),
    taskId: row.taskId == null ? null : String(row.taskId),
    seq: Number(row.seq),
    type: String(row.type),
    payload: (row.payload as Record<string, unknown>) ?? {},
    createdAt: toIso(row.createdAt),
  };
}

const ARTIFACT_FILE_TYPES = new Set(["markdown", "json", "text", "code", "html", "csv"]);

function mapArtifact(row: Record<string, unknown>): Artifact {
  const rawType = String(row.type ?? row.kind ?? "markdown");
  const type = ARTIFACT_FILE_TYPES.has(rawType) ? rawType : "markdown";
  const name = row.name == null ? (row.title == null ? null : String(row.title)) : String(row.name);
  return {
    id: String(row.id),
    projectId: String(row.projectId),
    runId: row.runId == null ? null : String(row.runId),
    taskId: row.taskId == null ? null : String(row.taskId),
    type,
    name,
    content: String(row.content),
    createdAt: toIso(row.createdAt),
  };
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const rows = await dbQuery<Record<string, unknown>>(
    `select p.id, p.name, p.updated_at as "updatedAt",
            cv.number as "currentVersionNumber", pv.number as "publishedVersionNumber"
     from projects p
     left join versions cv on cv.id = p.current_version_id
     left join versions pv on pv.id = p.published_version_id
     order by p.updated_at desc
     limit 50`,
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    currentVersionNumber:
      row.currentVersionNumber == null ? null : Number(row.currentVersionNumber),
    publishedVersionNumber:
      row.publishedVersionNumber == null ? null : Number(row.publishedVersionNumber),
    updatedAt: toIso(row.updatedAt),
  }));
}

export async function createProject(nameInput?: string): Promise<Project> {
  const name = (nameInput || "").trim().slice(0, 80) || "Untitled app";
  const id = `prj_${randomUUID()}`;
  const schemaName = `app_${randomBytes(8).toString("hex")}`;
  await dbQuery(
    `insert into projects (id, name, schema_name) values ($1, $2, $3)`,
    [id, name, schemaName],
  );
  const project = await getProject(id);
  if (!project) throw new Error("Failed to create project");
  return project;
}

export async function getProject(id: string): Promise<Project | null> {
  const rows = await dbQuery<ProjectDbRow>(
    `select ${PROJECT_COLUMNS} from projects p where p.id = $1`,
    [id],
  );
  return rows[0] ? mapProject(rows[0]) : null;
}

export async function getProjectMessages(projectId: string): Promise<Message[]> {
  const rows = await dbQuery<Record<string, unknown>>(
    `select id, project_id as "projectId", role, content, images, created_at as "createdAt"
     from messages where project_id = $1 order by created_at asc`,
    [projectId],
  );
  return rows.map(mapMessage);
}

export async function getProjectVersions(projectId: string): Promise<Version[]> {
  const rows = await dbQuery<Record<string, unknown>>(
    `select id, project_id as "projectId", number, html, files, schema_snapshot as "schemaSnapshot",
            summary, parent_version_id as "parentVersionId", source_run_id as "sourceRunId",
            created_at as "createdAt"
     from versions where project_id = $1 order by number desc`,
    [projectId],
  );
  return rows.map(mapVersion);
}

export async function getVersion(
  projectId: string,
  versionId: string,
): Promise<Version | null> {
  const rows = await dbQuery<Record<string, unknown>>(
    `select id, project_id as "projectId", number, html, files, schema_snapshot as "schemaSnapshot",
            summary, parent_version_id as "parentVersionId", source_run_id as "sourceRunId",
            created_at as "createdAt"
     from versions where project_id = $1 and id = $2`,
    [projectId, versionId],
  );
  return rows[0] ? mapVersion(rows[0]) : null;
}

export async function getCurrentVersion(projectId: string): Promise<Version | null> {
  const project = await getProject(projectId);
  if (!project?.currentVersionId) return null;
  return getVersion(projectId, project.currentVersionId);
}

export async function getProjectState(projectId: string): Promise<ProjectState | null> {
  const project = await getProject(projectId);
  if (!project) return null;

  const [messages, versions] = await Promise.all([
    getProjectMessages(projectId),
    getProjectVersions(projectId),
  ]);

  const runRows = await dbQuery<Record<string, unknown>>(
    `select id, project_id as "projectId", status, input_message_id as "inputMessageId",
            started_at as "startedAt", finished_at as "finishedAt", usage, error
     from agent_runs where project_id = $1 order by started_at desc limit 1`,
    [projectId],
  );
  const latestRun = runRows[0] ? mapRun(runRows[0]) : null;
  const latestRunId = latestRun?.id ?? null;
  let tasks: AgentTask[] = [];
  let events: AgentEvent[] = [];
  if (latestRunId) {
    const taskRows = await dbQuery<Record<string, unknown>>(
      `select id, run_id as "runId", project_id as "projectId", task_index as "taskIndex",
              role_title as "roleTitle", capabilities, worker_spec as "workerSpec", status,
              result, usage, created_at as "createdAt", finished_at as "finishedAt"
       from agent_tasks where run_id = $1 order by task_index asc`,
      [latestRunId],
    );
    const eventRows = await dbQuery<Record<string, unknown>>(
      `select id, run_id as "runId", project_id as "projectId", task_id as "taskId",
              seq, type, payload, created_at as "createdAt"
       from agent_events where run_id = $1 order by seq asc limit 1000`,
      [latestRunId],
    );
    tasks = taskRows.map(mapTask);
    events = eventRows.map(mapEvent);
  }

  return { project, messages, versions, tasks, events, latestRunId, latestRun };
}

export async function getProjectWorkflow(
  projectId: string,
  limit = 20,
): Promise<WorkflowRun[]> {
  const boundedLimit = Math.max(1, Math.min(50, limit));
  const runRows = await dbQuery<Record<string, unknown>>(
    `select r.id, r.status, r.error, r.usage,
            r.started_at as "startedAt", r.finished_at as "finishedAt",
            m.content as "promptContent", m.images as "promptImages"
     from agent_runs r
     left join messages m on m.id = r.input_message_id
     where r.project_id = $1
     order by r.started_at desc
     limit $2`,
    [projectId, boundedLimit],
  );
  if (!runRows.length) return [];

  const runIds = runRows.map((row) => String(row.id));
  const [taskRows, eventRows, artifactRows] = await Promise.all([
    dbQuery<Record<string, unknown>>(
      `select id, run_id as "runId", project_id as "projectId", task_index as "taskIndex",
              role_title as "roleTitle", capabilities, worker_spec as "workerSpec", status,
              result, usage, created_at as "createdAt", finished_at as "finishedAt"
       from agent_tasks
       where run_id = any($1::text[])
       order by run_id, task_index asc`,
      [runIds],
    ),
    dbQuery<Record<string, unknown>>(
      `select id, run_id as "runId", project_id as "projectId", task_id as "taskId",
              seq, type, payload, created_at as "createdAt"
       from agent_events
       where run_id = any($1::text[])
       order by run_id, seq asc`,
      [runIds],
    ),
    dbQuery<Record<string, unknown>>(
      `select id, project_id as "projectId", run_id as "runId", task_id as "taskId",
              kind, type, name, title, content, created_at as "createdAt"
       from artifacts
       where run_id = any($1::text[])
       order by created_at asc`,
      [runIds],
    ),
  ]);

  const tasksByRun = new Map<string, AgentTask[]>();
  for (const row of taskRows.map(mapTask)) {
    const list = tasksByRun.get(row.runId) ?? [];
    list.push(row);
    tasksByRun.set(row.runId, list);
  }
  const eventsByRun = new Map<string, AgentEvent[]>();
  for (const row of eventRows.map(mapEvent)) {
    const list = eventsByRun.get(row.runId) ?? [];
    list.push(row);
    eventsByRun.set(row.runId, list);
  }
  const artifactsByRun = new Map<string, Artifact[]>();
  for (const row of artifactRows.map(mapArtifact)) {
    const runId = row.runId ?? "";
    const list = artifactsByRun.get(runId) ?? [];
    list.push(row);
    artifactsByRun.set(runId, list);
  }

  return runRows.map((row) => {
    const id = String(row.id);
    const events = eventsByRun.get(id) ?? [];
    const reverseEvents = [...events].reverse();
    const versionEvent = reverseEvents.find((event) => event.type === "version_created");
    const versionNumber = Number(versionEvent?.payload.versionNumber);
    const versionId =
      typeof versionEvent?.payload.versionId === "string"
        ? versionEvent.payload.versionId
        : "";
    const schemaEvent = reverseEvents.find((event) => event.type === "schema_committed");
    const schemaRevision =
      schemaEvent && typeof schemaEvent.payload.schemaRevision === "number"
        ? schemaEvent.payload.schemaRevision
        : null;
    return {
      id,
      status: String(row.status),
      error: row.error == null ? null : String(row.error),
      usage: row.usage ?? null,
      startedAt: toIso(row.startedAt),
      finishedAt: row.finishedAt == null ? null : toIso(row.finishedAt),
      prompt:
        row.promptContent == null
          ? null
          : {
              content: String(row.promptContent),
              images: parseMessageImages(row.promptImages),
            },
      tasks: tasksByRun.get(id) ?? [],
      events,
      artifacts: artifactsByRun.get(id) ?? [],
      version:
        versionEvent && Number.isFinite(versionNumber)
          ? { id: versionId, number: versionNumber }
          : null,
      schemaRevision,
    };
  });
}

export async function createRunForUserMessage(
  projectId: string,
  content: string,
  images: MessageImage[] = [],
): Promise<{ runId: string; messageId: string }> {
  const messageId = `msg_${randomUUID()}`;
  const runId = `run_${randomUUID()}`;
  await withTransaction(async (client) => {
    const project = await client.query(`select id from projects where id = $1`, [projectId]);
    if (!project.rowCount) throw new Error("Project not found");
    await client.query(
      `insert into messages (id, project_id, role, content, images) values ($1, $2, 'user', $3, $4::jsonb)`,
      [messageId, projectId, content, JSON.stringify(images)],
    );
    await client.query(
      `insert into agent_runs (id, project_id, status, input_message_id) values ($1, $2, 'running', $3)`,
      [runId, projectId, messageId],
    );
    await client.query(`update projects set updated_at = now() where id = $1`, [projectId]);
  });
  return { runId, messageId };
}

export async function finishRunSuccess(
  runId: string,
  assistantContent: string,
  usage: unknown,
): Promise<void> {
  await withTransaction(async (client) => {
    const run = await client.query<{ project_id: string }>(
      `select project_id from agent_runs where id = $1 for update`,
      [runId],
    );
    if (!run.rows[0]) throw new Error("Run not found");
    const projectId = run.rows[0].project_id;
    await client.query(
      `insert into messages (id, project_id, role, content) values ($1, $2, 'assistant', $3)`,
      [`msg_${randomUUID()}`, projectId, assistantContent],
    );
    await client.query(
      `update agent_runs set status = 'succeeded', usage = $2::jsonb, finished_at = now(), error = null where id = $1`,
      [runId, JSON.stringify(usage ?? null)],
    );
    await client.query(`update projects set updated_at = now() where id = $1`, [projectId]);
  });
}

export async function failRun(runId: string, errorMessage: string): Promise<void> {
  await withTransaction(async (client) => {
    const run = await client.query<{ project_id: string }>(
      `select project_id from agent_runs where id = $1 for update`,
      [runId],
    );
    const projectId = run.rows[0]?.project_id;
    await client.query(
      `update agent_runs set status = 'failed', error = $2, finished_at = now() where id = $1`,
      [runId, errorMessage.slice(0, 4000)],
    );
    if (projectId) {
      await client.query(`update projects set updated_at = now() where id = $1`, [projectId]);
    }
  });
}

export async function createTask(input: {
  runId: string;
  projectId: string;
  taskIndex?: number;
  roleTitle: string;
  capabilities: Capability[];
  workerSpec: WorkerSpec;
}): Promise<string> {
  const id = `task_${randomUUID()}`;
  await withTransaction(async (client) => {
    let taskIndex = input.taskIndex;
    if (taskIndex === undefined) {
      const result = await client.query<{ next: number }>(
        `select coalesce(max(task_index), -1) + 1 as next from agent_tasks where run_id = $1`,
        [input.runId],
      );
      taskIndex = Number(result.rows[0]?.next ?? 0);
    }
    await client.query(
      `insert into agent_tasks (id, run_id, project_id, task_index, role_title, capabilities, worker_spec, status)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, 'running')`,
      [
        id,
        input.runId,
        input.projectId,
        taskIndex,
        input.roleTitle,
        JSON.stringify(input.capabilities),
        JSON.stringify(input.workerSpec),
      ],
    );
  });
  return id;
}

export async function finishTask(
  taskId: string,
  status: "succeeded" | "failed",
  result: unknown,
  usage: unknown,
): Promise<void> {
  await dbQuery(
    `update agent_tasks set status = $2, result = $3::jsonb, usage = $4::jsonb, finished_at = now() where id = $1`,
    [taskId, status, JSON.stringify(result ?? null), JSON.stringify(usage ?? null)],
  );
}

export async function insertAgentEvent(input: {
  runId: string;
  projectId: string;
  taskId?: string | null;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  await dbQuery(
    `insert into agent_events (run_id, project_id, task_id, seq, type, payload) values ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      input.runId,
      input.projectId,
      input.taskId ?? null,
      input.seq,
      input.type,
      JSON.stringify(input.payload),
    ],
  );
}

export async function saveArtifact(input: {
  projectId: string;
  runId: string;
  taskId?: string;
  type: string;
  name: string;
  content: string;
}): Promise<Artifact> {
  const id = `art_${randomUUID()}`;
  const taskId = input.taskId ?? null;
  const name = input.name.trim();
  const type = ARTIFACT_FILE_TYPES.has(input.type) ? input.type : "markdown";
  // `kind`/`title` stay in the DB for backwards compatibility.
  await dbQuery(
    `insert into artifacts (id, project_id, run_id, task_id, kind, type, name, title, content) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, input.projectId, input.runId, taskId, type, type, name, name, input.content],
  );
  return {
    id,
    projectId: input.projectId,
    runId: input.runId,
    taskId,
    type,
    name,
    content: input.content,
    createdAt: new Date().toISOString(),
  };
}

export async function getArtifact(
  projectId: string,
  artifactId: string,
): Promise<Artifact | null> {
  const rows = await dbQuery<Record<string, unknown>>(
    `select id, project_id as "projectId", run_id as "runId", task_id as "taskId",
            kind, type, name, title, content, created_at as "createdAt"
     from artifacts where project_id = $1 and id = $2`,
    [projectId, artifactId],
  );
  return rows[0] ? mapArtifact(rows[0]) : null;
}

export async function commitSchemaForProject(
  projectId: string,
  tablesInput: unknown,
): Promise<CommitSchemaResult> {
  const parsed = schemaInputSchema.safeParse({ tables: tablesInput });
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    };
  }
  const next = normalizeSchema(parsed.data);

  return withTransaction(async (client) => {
    const projectResult = await client.query<ProjectDbRow>(
      `select ${PROJECT_COLUMNS} from projects p where p.id = $1 for update`,
      [projectId],
    );
    const project = projectResult.rows[0];
    if (!project) return { ok: false, errors: ["Project not found"] };

    const current = project.schemaSnapshot ?? { tables: [] };
    const { errors, statements, changed } = buildStatements(
      project.schemaName,
      current,
      next,
    );
    if (errors.length) return { ok: false, errors };

    if (!changed) {
      return {
        ok: true,
        schema: next,
        schemaRevision: project.schemaRevision,
        statements: [],
      };
    }

    for (const statement of statements) {
      await client.query(statement);
    }

    const nextRevision = project.schemaRevision + 1;
    await client.query(
      `update projects set schema_snapshot = $2::jsonb, schema_revision = $3, updated_at = now() where id = $1`,
      [projectId, JSON.stringify(next), nextRevision],
    );
    await client.query(
      `insert into app_schema_migrations (project_id, revision, statements) values ($1, $2, $3::jsonb)`,
      [projectId, nextRevision, JSON.stringify(statements)],
    );

    return {
      ok: true,
      schema: next,
      schemaRevision: nextRevision,
      statements,
    };
  });
}

export async function createVersion(input: {
  projectId: string;
  runId: string | null;
  html: string;
  files?: Record<string, string> | null;
  summary?: string | null;
}): Promise<Version> {
  return withTransaction(async (client) => {
    const projectResult = await client.query<ProjectDbRow>(
      `select ${PROJECT_COLUMNS} from projects p where p.id = $1 for update`,
      [input.projectId],
    );
    const project = projectResult.rows[0];
    if (!project) throw new Error("Project not found");

    const numberResult = await client.query<{ next: number }>(
      `select coalesce(max(number), 0) + 1 as next from versions where project_id = $1`,
      [input.projectId],
    );
    const number = Number(numberResult.rows[0]?.next ?? 1);
    const id = `ver_${randomUUID()}`;
    const summary = (input.summary || "").trim().slice(0, 2000) || null;
    const result = await client.query<Record<string, unknown>>(
      `insert into versions (id, project_id, number, html, files, schema_snapshot, summary, parent_version_id, source_run_id)
       values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
       returning id, project_id as "projectId", number, html, files, schema_snapshot as "schemaSnapshot",
                 summary, parent_version_id as "parentVersionId", source_run_id as "sourceRunId",
                 created_at as "createdAt"`,
      [
        id,
        input.projectId,
        number,
        input.html,
        input.files ? JSON.stringify(input.files) : null,
        JSON.stringify(project.schemaSnapshot ?? { tables: [] }),
        summary,
        project.currentVersionId,
        input.runId,
      ],
    );
    await client.query(
      `update projects set current_version_id = $2, updated_at = now() where id = $1`,
      [input.projectId, id],
    );
    return mapVersion(result.rows[0]);
  });
}

export async function setPublishedVersion(
  projectId: string,
  versionId?: string | null,
): Promise<Project> {
  const project = await getProject(projectId);
  if (!project) throw new Error("Project not found");
  const targetId = versionId || project.currentVersionId;
  if (!targetId) throw new Error("No version to publish");
  const version = await getVersion(projectId, targetId);
  if (!version) throw new Error("Version not found");
  await dbQuery(
    `update projects set published_version_id = $2, updated_at = now() where id = $1`,
    [projectId, targetId],
  );
  const updated = await getProject(projectId);
  if (!updated) throw new Error("Project not found");
  return updated;
}

export async function rollbackProject(
  projectId: string,
  versionId: string,
): Promise<Project> {
  const version = await getVersion(projectId, versionId);
  if (!version) throw new Error("Version not found");
  await dbQuery(
    `update projects set current_version_id = $2, updated_at = now() where id = $1`,
    [projectId, versionId],
  );
  const updated = await getProject(projectId);
  if (!updated) throw new Error("Project not found");
  return updated;
}

export async function getPublishedApp(projectId: string): Promise<{
  project: Project;
  version: Version;
} | null> {
  const project = await getProject(projectId);
  if (!project?.publishedVersionId) return null;
  const version = await getVersion(projectId, project.publishedVersionId);
  if (!version) return null;
  return { project, version };
}
