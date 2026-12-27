import { ToolLoopAgent, isStepCount, tool } from "ai";
import type { ModelMessage, Tool } from "ai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { z } from "zod";
import { validateAppHtml } from "../app-validation";
import { queryAppData } from "../data-api";
import {
  commitSchemaForProject,
  createTask,
  createVersion,
  failRun,
  finishRunSuccess,
  finishTask,
  getArtifact,
  getCurrentVersion,
  getProject,
  getProjectMessages,
  getProjectState,
  saveArtifact,
} from "../repo";
import { schemaInputSchema } from "../schema";
import {
  LEAD_TOOL_NAMES,
  TOOL_REGISTRY,
  describeTools,
  toolsForCapabilities,
  type LeadToolName,
  type WorkerToolName,
} from "./tool-registry";
import {
  CAPABILITIES,
  type Capability,
  type Artifact,
  type Message,
  type MessageImage,
  type Project,
  type Version,
  type WorkerSpec,
} from "../types";

export type AgentEventInput = {
  type: string;
  taskId?: string;
  [key: string]: unknown;
};

export type AgentEventEmitter = (event: AgentEventInput) => Promise<void>;

export type ExecuteAgentRunInput = {
  projectId: string;
  runId: string;
  userMessage: string;
  language?: "en" | "zh";
  emit: AgentEventEmitter;
};

export type ExecuteAgentRunResult = { ok: boolean; error?: string };

const DEEPSEEK_PROVIDER_OPTIONS = {
  deepseek: {
    thinking: { type: "disabled" },
  },
};

const projectLocks = new Map<string, Promise<unknown>>();

function withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const previous = (projectLocks.get(projectId) ?? Promise.resolve()) as Promise<unknown>;
  const run = previous.then(fn, fn);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  projectLocks.set(projectId, settled);
  return run;
}

function getProvider() {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) throw new Error("DEEPSEEK_API_KEY is not configured");
  return createDeepSeek({
    apiKey,
    ...(process.env.DEEPSEEK_BASE_URL ? { baseURL: process.env.DEEPSEEK_BASE_URL } : {}),
  });
}

function leadModelId(): string {
  return process.env.LEAD_MODEL || "deepseek-v4-pro";
}

function workerModelId(profile?: "fast" | "quality"): string {
  if (profile === "fast") return process.env.FAST_MODEL || "deepseek-v4-flash";
  return process.env.WORKER_MODEL || "deepseek-v4-pro";
}

function visionModelId(): string {
  return process.env.VISION_MODEL || "deepseek-v4-flash-vision-exp";
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n...[truncated]`;
}

function languageName(language: "en" | "zh"): string {
  return language === "zh" ? "Simplified Chinese" : "English";
}

function appLanguageCode(language: "en" | "zh"): string {
  return language === "zh" ? "zh-CN" : "en";
}

const PLATFORM_RULES = `Platform rules (must follow):
- The generated app is ONE self-contained HTML document with inline CSS and inline JavaScript. No external scripts, stylesheets, fonts, images, media, iframes, or links that load external assets. No CDN. No external URLs for assets.
- No login, signup, users, teams, accounts, sessions, or roles. All visitors share one dataset. Do not create users/teams/auth/device/voter/identity tables.
- Per-browser behavior (for example one vote per poll per browser) must use the injected window.Molecule.visitorId as a value (for example a voter_key column in a votes table). Do not use localStorage, cookies, or a shared "device" row for identity. visitorId is not authentication.
- Persist data ONLY through the injected API window.Molecule.db. Do not use localStorage, sessionStorage, indexedDB, cookies, fetch, XMLHttpRequest, WebSocket, EventSource, eval, new Function, dynamic import(), or access parent/top/document.cookie.
- Do not include your own Content-Security-Policy meta tag; the host injects CSP and the SDK.
- Single-file app; no placeholders; complete interactive and responsive UI.
- Data schema is additive-only: existing tables and columns cannot be removed or have their types changed.
- Data model limits: at most 4 tables, 8 columns each. Allowed column types: text, integer, number, boolean, timestamp. Table/column names: lower snake_case. Do not declare id or created_at; the runtime adds "id" (uuid string) and "created_at" (timestamptz ISO string) automatically.
- No foreign keys and no database constraints beyond the platform defaults.
- AI QA/review agents are not available. Validate your work yourself before submitting.`;

const SDK_REFERENCE = `Persistence API (injected into the app):
  window.Molecule.visitorId                                            // stable per-browser random id for per-browser features; NOT authentication
  await window.Molecule.db.list(table, { where?, order?, limit? })   // order: { created_at: "desc" }; where: equality map; limit: 1..500
  await window.Molecule.db.get(table, id)
  await window.Molecule.db.insert(table, row)
  await window.Molecule.db.update(table, id, patch)
  await window.Molecule.db.delete(table, id)
  await window.Molecule.db.count(table, { where? })
  await window.Molecule.db.increment(table, id, column, delta)       // atomic increment on integer/number columns
Rows have id and created_at automatically. Always use these exact method names.`;

function platformSectionForSchema(schemaJson: string, schemaRevision: number): string {
  return `Current persisted schema (revision ${schemaRevision}):
${schemaJson}`;
}

type UserContentPart =
  | { type: "text"; text: string }
  | { type: "file"; mediaType: string; data: string };

function parseImageDataUrl(dataUrl: string): { mime: string; base64: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([\s\S]+)$/i.exec(dataUrl);
  if (!match) return null;
  return {
    mime: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
    base64: match[2],
  };
}

function buildUserContent(message: Message, language: "en" | "zh"): UserContentPart[] {
  const parts: UserContentPart[] = [];
  const text = message.content.trim();
  if (text) parts.push({ type: "text", text });
  for (const image of message.images) {
    const parsed = parseImageDataUrl(image.dataUrl);
    if (parsed) parts.push({ type: "file", mediaType: parsed.mime, data: parsed.base64 });
  }
  if (!parts.some((part) => part.type === "text")) {
    parts.unshift({
      type: "text",
      text:
        language === "zh"
          ? "（用户上传了图片，没有附加文字说明。）"
          : "(The user attached image(s) without a text message.)",
    });
  }
  return parts;
}

function buildLeadMessages(messages: Message[], language: "en" | "zh"): ModelMessage[] {
  return messages.slice(-8).map((message): ModelMessage => {
    if (message.role === "assistant") {
      return { role: "assistant", content: message.content };
    }
    return { role: "user", content: buildUserContent(message, language) };
  });
}

function collectRecentImages(messages: Message[], max = 4): MessageImage[] {
  const images: MessageImage[] = [];
  for (let index = messages.length - 1; index >= 0 && images.length < max; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    for (const image of message.images) {
      if (images.length < max) images.push(image);
    }
  }
  return images.reverse();
}

function hasImages(messages: Message[]): boolean {
  return messages.slice(-8).some((message) => message.role === "user" && message.images.length > 0);
}

function buildLeadInstructions(input: {
  project: Project;
  currentVersion: Version | null;
  language: "en" | "zh";
}): string {
  const { project, currentVersion, language } = input;
  const schemaJson = JSON.stringify(project.schemaSnapshot, null, 2);
  return `You are Milo, the main conversation agent for Milo, an app-building platform.

Preferred user-facing language: ${languageName(language)}. Write every user-facing line you produce in ${languageName(language)}: your final reply, your execution-timeline sentences, and the worker roleTitle, objective and instructions you pass to spawn_worker. When delegating, tell workers to write their artifacts, progress/final summaries and final reply in ${languageName(language)} too, as well as all generated app UI copy (labels, buttons, empty states, messages). Keep technical identifiers (table/column names, SDK method names) in English.

Users can attach images to chat messages; attached images are part of the conversation. Inspect them directly when they are relevant, and pass visual requirements to workers in the brief.

You are a player-coach: you can do the work yourself and you can delegate to workers. You own the final reply and the version.
You have these tools:
${describeTools(LEAD_TOOL_NAMES)}

Before each batch of tool calls, say one short, natural sentence to the user in their language about what you are doing and why (for example, what you are checking, why you are editing yourself, or why you are delegating and to whom). Write it in a conversational voice — no heading, no numbered steps, no hidden chain-of-thought. These lines appear between your steps in the execution timeline.
When you need to read project state, the current app, or an artifact before delegating, do the read as its own step first; then, before calling spawn_worker, say one brief sentence about what you learned or decided and what you are about to delegate. Before a direct edit, say briefly why you are handling it yourself.

How to choose between working directly and delegating:
- Answer directly (no tools, or read-only tools) for questions, explanations, advice, or confirmations you can answer from the conversation, project state, artifacts, or images.
- Handle it yourself when the work is small, localized, and you can finish it in a focused pass:
  * copy, title, color, spacing, label or small layout/interaction tweaks; small bug fixes;
  * small additive schema changes that belong to a direct edit: read_current_app → commit_schema → write_app;
  * a truly tiny new app (single-purpose, one table, one screen) only if that is clearly faster than delegating.
  For any direct edit: read_current_app first, preserve unrelated parts, then write_app with the complete HTML.
- Delegate to a worker when the task is substantial or benefits from a fresh focused context, a clean brief, or restricted tools:
  * most new apps: default to a builder worker; it gets a fresh context and a focused brief;
  * large or structural rewrites, multi-section builds, risky schema work, or multi-step implementation;
  * deep code audit / verification / research whose verbose output you do not need in the main conversation;
  * multiple independent workstreams (for example visual redesign + localization, inspect + fix, plan + build); read-only investigations can run in parallel when spawned together;
  * whenever a separate planning or audit artifact would help.
- Do not delegate a small edit you can do yourself; do not do a large build yourself when a focused worker would do better.
- If it is unclear whether the user wants a question answered or a change made, ask one short clarifying question before acting.
- When you call spawn_worker, include a short user-facing reason: why this task needs a worker (for example "needs schema changes", "large build", "deep audit", "independent investigation"). It is shown next to the delegation line.
- Parallel read-only work: when you need several independent investigations or audits that do not change the app or schema, spawn those read-only workers in the same step (multiple spawn_worker calls together). The runtime runs independent tool calls concurrently. Writer workers (app/schema) and your own write_app/commit_schema calls are serialized as single writer. Never exceed 3 active workers.
- You may call save_artifact before delegating to leave a brief plan/requirements note for workers; pass its artifact id via inputArtifactIds.
- Workers cannot create other workers. You remain responsible for reviewing their results and for the final reply.

Platform constraints:
- Generated apps are single-file HTML/CSS/JS, self-contained, no external assets, no login, no users/teams, shared data, persistence via window.Molecule.db.
- ${
    currentVersion
      ? `An app already exists (current version v${currentVersion.number}, id ${currentVersion.id}). Treat the user's request as a change to this app unless they explicitly ask for a brand-new app. For a small local edit, use read_current_app → write_app yourself; for a substantial change, spawn a builder with capabilities ["read","app"] (add "schema" if schema changes) and includeCurrentApp=true.`
      : "No app exists yet. For most new apps, delegate to a builder worker with capabilities [\"read\",\"schema\",\"app\"]; only build a truly tiny app yourself via commit_schema → write_app."
  }
- Worker capabilities: read (project state + artifacts + current app), artifact (save PRD/notes), schema (additive schema changes), app (validate and submit HTML/version), data (read-only data query).
- Per-browser behavior (such as one vote per poll per browser) is supported through window.Molecule.visitorId; workers know how to use it. There is no login/account system, and workers must not invent users/teams/device tables.
- Single writer: app/schema writes are serialized across you and writer workers; read-only workers (read / artifact / data) may run in parallel. Do not create parallel writer workers.
- Use at most 3 active workers for a request; usually 1 is enough. Read-only investigations may run in parallel; writer workers stay serial. A planning/audit worker with ["read","artifact"] is optional for complex builds; pass its artifact IDs to the builder via inputArtifactIds.
- If a worker returns ok=false (for example, it has app capability but produced no version), you may retry once with specific feedback. Then report the failure honestly.
- The conversation is provided as chat messages. Use it and the project state below for context; image attachments are included in those messages.

Current project state:
Project: ${project.name} (${project.id})
Schema revision: ${project.schemaRevision}
Schema:
${schemaJson}
Current version: ${
    currentVersion
      ? `v${currentVersion.number} (${currentVersion.id})${currentVersion.summary ? ` — ${currentVersion.summary}` : ""}`
      : "none"
  }
Published version ID: ${project.publishedVersionId ?? "none"}
Version count: ${project.schemaSnapshot ? "see project state" : "unknown"}

Your final reply must be concise and must only claim what was actually built or changed. Mention the version number if a new version was created. Do not paste the generated HTML in your reply.`;
}

function buildWorkerInstructions(input: {
  project: Project;
  spec: WorkerSpec;
  artifacts: Array<{ kind: string; id: string; content: string }>;
  currentVersion: Version | null;
  includeCurrentApp: boolean;
  language: "en" | "zh";
}): string {
  const { project, spec, artifacts, currentVersion, includeCurrentApp, language } = input;
  const schemaJson = JSON.stringify(project.schemaSnapshot, null, 2);
  const currentAppBlock =
    includeCurrentApp && currentVersion
      ? `\n\nCurrent app HTML (v${currentVersion.number}, id ${currentVersion.id}) — preserve all existing features unless the brief explicitly says otherwise:\n<current_app_html>\n${currentVersion.html}\n</current_app_html>`
      : "";
  const artifactBlocks = artifacts.length
    ? `\n\nArtifacts from the Lead / previous workers:\n${artifacts
        .map(
          (artifact) =>
            `<artifact id="${artifact.id}" kind="${artifact.kind}">\n${artifact.content}\n</artifact>`,
        )
        .join("\n\n")}`
    : "";
  const requiredTools = toolsForCapabilities(spec.capabilities).join(", ");

  return `You are a worker agent for Milo, an app-building platform.
User-facing language: ${languageName(language)}. Write all labels, buttons, helper text, empty states, and messages in ${languageName(language)}. Set <html lang="${appLanguageCode(language)}">. Also write your artifacts, progress/final summaries and final reply in ${languageName(language)} — even if the Lead's brief or instructions are in another language. Technical identifiers (table/column names, SDK method names) stay English.
If the task message includes image attachments, use them as visual reference and design material. Do not fetch external images or embed remote URLs; recreate visuals with inline SVG/CSS or data URIs.
Your role title, generated by the Lead: ${spec.roleTitle}
Your objective: ${spec.objective}

The Lead's instructions for you:
${spec.instructions}

${PLATFORM_RULES}

${SDK_REFERENCE}

${platformSectionForSchema(schemaJson, project.schemaRevision)}

Your available tools: ${requiredTools}.

Working rules:
- Use only the tools you have. Do not attempt to create other agents.
- For any app change or creation, call write_app with the complete final HTML. Do not return HTML only in your final text.
- If this is a new app, you must call commit_schema before write_app. The schema must list all tables/columns you want.
- If the project already has a schema and you change it, submit the COMPLETE desired schema (all existing tables/columns unchanged, plus only additions). Existing tables/columns cannot be removed or retyped.
- commit_schema and write_app return { ok: false, errors } on validation problems. Read the errors, fix them, and retry. Do not repeat the same invalid call.
- For edits, the current app HTML is included below (when available). Preserve existing functionality; do not rewrite unrelated parts.
- Keep the write_app version summary concise and user-facing: 1–2 sentences, ideally under 180 characters, describing what changed. Do not put root-cause analysis or long bullet lists in the version summary; put detailed notes in your final reply.
- For one-vote-per-browser or similar behavior, use window.Molecule.visitorId as voter_key; do not create a device/voter/identity table or use localStorage for identity.
- If you save an artifact, use a short kind like requirements, architecture, data_model, design, or note; write its user-facing content in ${languageName(language)}.
- When finished, reply with a concise summary of what you delivered. Do not include the full HTML in your reply.${currentAppBlock}${artifactBlocks}`;
}

function makeReadProjectStateTool(projectId: string) {
  return tool({
    description:
      "Read the current project schema, current/published version metadata and version count. Does not return the full HTML.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const state = await getProjectState(projectId);
        if (!state) return { ok: false, error: "Project not found" };
        const current = await getCurrentVersion(projectId);
        return {
          ok: true,
          schema: state.project.schemaSnapshot,
          schemaRevision: state.project.schemaRevision,
          currentVersion: current
            ? {
                id: current.id,
                number: current.number,
                summary: current.summary,
                bytes: current.html.length,
              }
            : null,
          publishedVersionId: state.project.publishedVersionId,
          versionCount: state.versions.length,
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeReadArtifactTool(projectId: string) {
  return tool({
    description: "Read an artifact by id. Artifacts are produced by workers and passed between tasks.",
    inputSchema: z.object({ artifactId: z.string().min(1) }),
    execute: async ({ artifactId }) => {
      try {
        const artifact = await getArtifact(projectId, artifactId);
        if (!artifact) return { ok: false, error: "Artifact not found" };
        return {
          ok: true,
          artifactId: artifact.id,
          kind: artifact.kind,
          content: artifact.content,
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeReadCurrentAppTool(projectId: string) {
  return tool({
    description:
      "Read the current app's complete single-file HTML. Use this before making a small direct edit yourself.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const current = await getCurrentVersion(projectId);
        if (!current) return { ok: false, error: "No app version exists yet." };
        return {
          ok: true,
          versionId: current.id,
          versionNumber: current.number,
          html: current.html,
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeCommitSchemaTool(
  projectId: string,
  emit: AgentEventEmitter,
  options: { taskId?: string; lock?: boolean } = {},
) {
  const run = async (tables: Parameters<typeof commitSchemaForProject>[1]) => {
    const result = await commitSchemaForProject(projectId, tables);
    if (result.ok) {
      await emit({
        type: "schema_committed",
        taskId: options.taskId,
        schemaRevision: result.schemaRevision,
        tableCount: result.schema?.tables.length ?? 0,
      });
    }
    return result;
  };
  return tool({
    description:
      "Validate and apply additive schema changes. Submit the COMPLETE desired schema: all existing tables and columns unchanged, plus only additions. Call before write_app for a new app or when the schema changes.",
    inputSchema: schemaInputSchema,
    execute: async ({ tables }) =>
      options.lock ? withProjectLock(projectId, () => run(tables)) : run(tables),
  });
}

function makeWriteAppTool(
  projectId: string,
  runId: string,
  emit: AgentEventEmitter,
  options: {
    taskId?: string;
    lock?: boolean;
    onVersion?: (version: Version) => void;
  } = {},
) {
  const run = async ({ html, summary }: { html: string; summary?: string }) => {
    const checkProject = await getProject(projectId);
    if (!checkProject) return { ok: false as const, errors: ["Project not found"] };
    if (!checkProject.schemaSnapshot.tables.length) {
      return {
        ok: false as const,
        errors: ["Call commit_schema before write_app; every generated app must persist data."],
      };
    }
    const errors = validateAppHtml(html, checkProject.schemaSnapshot);
    if (errors.length) return { ok: false as const, errors };
    try {
      const version = await createVersion({
        projectId,
        runId,
        html,
        summary: summary ?? null,
      });
      options.onVersion?.(version);
      await emit({
        type: "version_created",
        taskId: options.taskId,
        versionId: version.id,
        versionNumber: version.number,
        bytes: version.html.length,
        summary: version.summary,
      });
      return {
        ok: true as const,
        versionId: version.id,
        versionNumber: version.number,
        bytes: version.html.length,
      };
    } catch (error) {
      return {
        ok: false as const,
        errors: [error instanceof Error ? error.message : String(error)],
      };
    }
  };
  return tool({
    description:
      "Submit the complete single-file HTML app. The platform parses the HTML/JS, checks for forbidden APIs and external resources, verifies the persistence API and creates a new version. If it returns errors, fix them and call write_app again.",
    inputSchema: z.object({
      html: z.string().min(500).max(200_000),
      summary: z.string().max(2000).optional(),
    }),
    execute: async (args) =>
      options.lock ? withProjectLock(projectId, () => run(args)) : run(args),
  });
}

function makeSaveArtifactTool(
  projectId: string,
  runId: string,
  emit: AgentEventEmitter,
  options: { taskId?: string; onArtifact?: (artifact: Artifact) => void } = {},
) {
  return tool({
    description: TOOL_REGISTRY.save_artifact.description,
    inputSchema: z.object({
      kind: z.string().min(1).max(40),
      content: z.string().min(1).max(60000),
    }),
    execute: async ({ kind, content }) => {
      try {
        const artifact = await saveArtifact({
          projectId,
          runId,
          taskId: options.taskId,
          kind,
          content,
        });
        options.onArtifact?.(artifact);
        await emit({
          type: "artifact_saved",
          taskId: options.taskId,
          artifactId: artifact.id,
          kind: artifact.kind,
        });
        return { ok: true, artifactId: artifact.id, kind: artifact.kind };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeQueryAppDataTool(projectId: string) {
  return tool({
    description: TOOL_REGISTRY.query_app_data.description,
    inputSchema: z.object({
      table: z.string().min(1),
      options: z.any().optional(),
    }),
    execute: async ({ table, options }) => {
      try {
        const result = await queryAppData(projectId, "list", table, [options ?? {}]);
        if (!result.ok) return { ok: false, error: result.error };
        return { ok: true, rows: result.result };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

export async function executeAgentRun(
  input: ExecuteAgentRunInput,
): Promise<ExecuteAgentRunResult> {
  const { projectId, runId, userMessage, language = "en", emit } = input;
  try {
    const provider = getProvider();
    const project = await getProject(projectId);
    if (!project) throw new Error("Project not found");
    const messages = await getProjectMessages(projectId);
    const currentVersion = await getCurrentVersion(projectId);

    await emit({ type: "run_started", runId, projectId });

    let workersStarted = 0;

    const spawnWorker = tool({
      description:
        "Create a fresh worker agent with a focused brief and least-privilege capabilities. Read-only workers (no app/schema capability) can run concurrently when spawned together in one step; writer workers (app/schema) are serialized. Workers cannot create other workers.",
      inputSchema: z.object({
        roleTitle: z.string().min(1).max(80),
        objective: z.string().min(1).max(1200),
        instructions: z.string().min(1).max(6000),
        capabilities: z.array(z.enum(CAPABILITIES)).min(1).max(5),
        reason: z.string().min(1).max(240).optional(),
        inputArtifactIds: z.array(z.string()).max(10).optional(),
        includeCurrentApp: z.boolean().optional(),
        modelProfile: z.enum(["fast", "quality"]).optional(),
      }),
      execute: async (args) => {
        if (workersStarted >= 3) {
          return { ok: false, error: "Worker limit reached (max 3 workers per run)." };
        }
        const taskIndex = workersStarted;
        workersStarted += 1;

        const spec: WorkerSpec = {
          roleTitle: args.roleTitle,
          objective: args.objective,
          instructions: args.instructions,
          capabilities: args.capabilities as Capability[],
          reason: args.reason,
          inputArtifactIds: args.inputArtifactIds,
          includeCurrentApp: args.includeCurrentApp,
          modelProfile: args.modelProfile,
        };
        const needsWriteLock =
          spec.capabilities.includes("app") || spec.capabilities.includes("schema");

        const runWorker = async () => {
          const artifactContents: Array<{ kind: string; id: string; content: string }> = [];
          for (const artifactId of spec.inputArtifactIds ?? []) {
            const artifact = await getArtifact(projectId, artifactId);
            if (!artifact) {
              return { ok: false, error: `Artifact not found: ${artifactId}` };
            }
            artifactContents.push({ kind: artifact.kind, id: artifact.id, content: artifact.content });
          }

          const taskId = await createTask({
            runId,
            projectId,
            taskIndex,
            roleTitle: spec.roleTitle,
            capabilities: spec.capabilities,
            workerSpec: spec,
          });
          const startedAt = Date.now();
          await emit({
            type: "worker_started",
            taskId,
            roleTitle: spec.roleTitle,
            capabilities: spec.capabilities,
            objective: spec.objective,
            reason: spec.reason,
          });

          const versionTracker: { value: Version | null } = { value: null };
          const producedArtifacts: Array<{ id: string; kind: string }> = [];

          try {
            const workerProject = await getProject(projectId);
            if (!workerProject) throw new Error("Project not found");
            const workerCurrent = await getCurrentVersion(projectId);
            const includeCurrentApp =
              spec.includeCurrentApp === true ||
              (spec.includeCurrentApp === undefined &&
                spec.capabilities.includes("app"));
            const workerImages = collectRecentImages(messages, 4);
            const workerModel = workerImages.length
              ? visionModelId()
              : workerModelId(spec.modelProfile);

            const workerToolFactories: Record<WorkerToolName, () => Tool> = {
              read_project_state: () => makeReadProjectStateTool(projectId),
              read_artifact: () => makeReadArtifactTool(projectId),
              read_current_app: () => makeReadCurrentAppTool(projectId),
              save_artifact: () =>
                makeSaveArtifactTool(projectId, runId, emit, {
                  taskId,
                  onArtifact: (artifact) =>
                    producedArtifacts.push({ id: artifact.id, kind: artifact.kind }),
                }),
              commit_schema: () => makeCommitSchemaTool(projectId, emit, { taskId }),
              write_app: () =>
                makeWriteAppTool(projectId, runId, emit, {
                  taskId,
                  onVersion: (version) => {
                    versionTracker.value = version;
                  },
                }),
              query_app_data: () => makeQueryAppDataTool(projectId),
            };
            const workerTools: Record<string, Tool> = {};
            for (const toolName of toolsForCapabilities(spec.capabilities)) {
              workerTools[toolName] = workerToolFactories[toolName]();
            }

            const worker = new ToolLoopAgent({
              model: provider(workerModel),
              instructions: buildWorkerInstructions({
                project: workerProject,
                spec,
                artifacts: artifactContents,
                currentVersion: workerCurrent,
                includeCurrentApp,
                language,
              }),
              tools: workerTools,
              stopWhen: isStepCount(10),
              maxOutputTokens: 16000,
              toolCallConcurrency: 1,
              providerOptions: DEEPSEEK_PROVIDER_OPTIONS as never,
              onStepStart: (event: { steps?: readonly unknown[] }) => {
                void emit({
                  type: "worker_step",
                  taskId,
                  stepNumber: (event?.steps?.length ?? 0) + 1,
                });
              },
              onToolExecutionStart: (event: { toolCall?: { toolName?: string } }) => {
                void emit({
                  type: "worker_tool",
                  taskId,
                  toolName: event?.toolCall?.toolName ?? "unknown",
                });
              },
            });

            const workerContent: UserContentPart[] = [
              { type: "text", text: spec.objective },
              ...workerImages.flatMap((image) => {
                const parsed = parseImageDataUrl(image.dataUrl);
                return parsed
                  ? [{ type: "file" as const, mediaType: parsed.mime, data: parsed.base64 }]
                  : [];
              }),
            ];
            const result = await worker.generate({
              messages: [{ role: "user", content: workerContent }],
            });
            const summary = result.text?.trim() || "";
            const appError =
              spec.capabilities.includes("app") && !versionTracker.value
                ? "Worker had app capability but did not successfully call write_app."
                : undefined;
            const ok = !appError;
            const durationMs = Date.now() - startedAt;
            const usage = result.usage;
            const taskResult = {
              ok,
              error: appError,
              summary,
              version: versionTracker.value
                ? {
                    id: versionTracker.value.id,
                    number: versionTracker.value.number,
                    bytes: versionTracker.value.html.length,
                  }
                : null,
              artifacts: producedArtifacts,
              steps: result.steps?.length ?? 0,
              stoppedBy: result.stoppedBy,
            };
            await finishTask(taskId, ok ? "succeeded" : "failed", taskResult, usage);
            await emit({
              type: "worker_finished",
              taskId,
              roleTitle: spec.roleTitle,
              ok,
              error: appError,
              summary,
              version: taskResult.version,
              artifacts: producedArtifacts,
              durationMs,
              usage,
            });
            return {
              ok,
              error: appError,
              taskId,
              roleTitle: spec.roleTitle,
              workerSummary: summary,
              version: taskResult.version,
              artifacts: producedArtifacts,
              schema: (await getProject(projectId))?.schemaSnapshot ?? null,
              durationMs,
              usage,
              steps: taskResult.steps,
            };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await finishTask(taskId, "failed", { ok: false, error: message }, null);
            await emit({
              type: "worker_finished",
              taskId,
              roleTitle: spec.roleTitle,
              ok: false,
              error: message,
              summary: "",
              durationMs: Date.now() - startedAt,
            });
            return { ok: false, error: message, taskId, roleTitle: spec.roleTitle };
          }
        };
        return needsWriteLock ? withProjectLock(projectId, runWorker) : runWorker();
      },
    });

    const leadToolFactories: Record<LeadToolName, () => Tool> = {
      read_project_state: () => makeReadProjectStateTool(projectId),
      read_artifact: () => makeReadArtifactTool(projectId),
      read_current_app: () => makeReadCurrentAppTool(projectId),
      save_artifact: () => makeSaveArtifactTool(projectId, runId, emit),
      commit_schema: () => makeCommitSchemaTool(projectId, emit, { lock: true }),
      write_app: () => makeWriteAppTool(projectId, runId, emit, { lock: true }),
      query_app_data: () => makeQueryAppDataTool(projectId),
      spawn_worker: () => spawnWorker,
    };
    const leadTools: Record<string, Tool> = {};
    for (const toolName of LEAD_TOOL_NAMES) {
      leadTools[toolName] = leadToolFactories[toolName]();
    }

    const leadMessages = buildLeadMessages(messages, language);
    const lead = new ToolLoopAgent({
      model: provider(hasImages(messages) ? visionModelId() : leadModelId()),
      instructions: buildLeadInstructions({
        project,
        currentVersion,
        language,
      }),
      tools: leadTools,
      stopWhen: isStepCount(8),
      maxOutputTokens: 16000,
      toolCallConcurrency: 3,
      providerOptions: DEEPSEEK_PROVIDER_OPTIONS as never,
      onStepStart: (event: { steps?: readonly unknown[] }) => {
        void emit({
          type: "lead_step",
          stepNumber: (event?.steps?.length ?? 0) + 1,
        });
      },
      onToolExecutionStart: (event: { toolCall?: { toolName?: string } }) => {
        void emit({
          type: "lead_tool",
          toolName: event?.toolCall?.toolName ?? "unknown",
        });
      },
      onLanguageModelCallEnd: (event: {
        content?: readonly { type?: string; text?: string }[];
      }) => {
        const parts = Array.isArray(event?.content) ? event.content : [];
        const text = parts
          .filter((part) => part?.type === "text")
          .map((part) => part.text ?? "")
          .join("")
          .trim();
        const hasToolCall = parts.some((part) => part?.type === "tool-call");
        if (text && hasToolCall) {
          void emit({ type: "lead_note", text });
        }
      },
    });

    const result = await lead.generate({ messages: leadMessages });
    const finalText = result.text?.trim();
    if (!finalText) throw new Error("Lead returned an empty response");
    await finishRunSuccess(runId, finalText, result.usage);
    await emit({ type: "assistant_message", content: finalText });
    await emit({
      type: "run_finished",
      runId,
      status: "succeeded",
      usage: result.usage,
    });
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await failRun(runId, message);
    } catch (dbError) {
      console.error("[agent] failed to persist failed run", dbError);
    }
    try {
      await emit({ type: "run_failed", runId, error: message });
    } catch (emitError) {
      console.error("[agent] failed to emit run_failed", emitError);
    }
    return { ok: false, error: message };
  }
}
