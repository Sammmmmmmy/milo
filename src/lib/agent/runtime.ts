import { ToolLoopAgent, isStepCount, tool } from "ai";
import type { ModelMessage, Tool } from "ai";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { z } from "zod";
import { buildAppApiClientSpec } from "../app-api-client-spec";
import { queryAppData } from "../data-api";
import {
  commitSchemaForProject,
  createTask,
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
  checkWorkspace,
  commitWorkspace,
  deleteWorkspaceFile,
  editWorkspaceFile,
  listWorkspaceFiles,
  readWorkspaceFile,
  searchWorkspaceFiles,
  writeWorkspaceFile,
} from "../workspace";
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
  type SchemaSnapshot,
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
- Generated apps are real Vite + React 19 (JSX) multi-file projects. The platform builds them with esbuild and serves the built HTML in a sandboxed iframe (allow-scripts allow-forms; CSP blocks real form submissions and network); the source files are stored in the version and shown in the code panel.
- Required project structure:
  * package.json — dependencies: react, react-dom; devDependencies may include only vite, @vitejs/plugin-react, typescript, @types/react, @types/react-dom; scripts: dev/build/preview.
  * vite.config.js — uses @vitejs/plugin-react (for the standalone Vite project; the platform build uses esbuild).
  * index.html — complete HTML with <div id="root"></div> and <script type="module" src="/src/main.jsx"></script>; set html lang.
  * src/main.jsx — imports React, createRoot from react-dom/client, imports "./styles.css", renders <App />.
  * src/App.jsx — main UI; split the UI into at least one additional component under src/components/.
  * src/styles.css — all styling in plain CSS (no Tailwind, CSS frameworks or external fonts).
- Allowed runtime imports: react, react-dom, react-dom/client, react/jsx-runtime, react/jsx-dev-runtime, and local relative modules. vite.config.js may import vite and @vitejs/plugin-react. No other npm packages; no CDN; no external URLs or assets. Everything visual must be CSS/SVG/data URIs generated in the project.
- No arbitrary server code. The platform generates the server/ contract folder automatically; do not create or edit server/ files. The backend is the platform Data API + per-app Postgres schema.
- No login, signup, users, teams, accounts, sessions, or roles. All visitors share one dataset. Do not create users/teams/auth/device/voter/identity tables.
- Per-browser behavior (for example one vote per poll per browser) must use the injected window.Molecule.visitorId as a value (for example a voter_key column in a votes table). Do not use localStorage, cookies, or a shared "device" row for identity. visitorId is not authentication.
- Data access: import and call the generated flat request functions from \`src/lib/api.js\` — one function per registered API route, e.g. \`list_films(options?)\`, \`get_films(id)\`, \`create_films(row)\`, \`update_films(id, patch)\`, \`delete_films(id)\`, \`count_films(options?)\`, \`increment_films(id, column, delta)\`. The file is generated by the platform and is read-only; do not edit or overwrite it. Underlying namespaced client (\`window.Molecule.api.<table>.<method>\`) and original low-level SDK (\`window.Molecule.db\`) remain available, but app components should use the generated request functions. Do NOT call fetch for data; do NOT use localStorage, sessionStorage, indexedDB, cookies, fetch, XMLHttpRequest, WebSocket, EventSource, eval, new Function, dynamic import(), or access parent/top/document.cookie.
- Do not include your own Content-Security-Policy meta tag; the host injects CSP and the SDK.
- Keep the project reasonable: at most 30 files, 120k characters per file, 400k total. Complete interactive, responsive UI; no placeholders; no dead code.
- Data schema is additive-only: existing tables and columns cannot be removed or have their types changed.
- Data model limits: at most 4 tables, 8 columns each. Allowed column types: text, integer, number, boolean, timestamp. Table/column names: lower snake_case. Do not declare id or created_at; the runtime adds "id" (uuid string) and "created_at" (timestamptz ISO string) automatically.
- No foreign keys and no database constraints beyond the platform defaults.
- AI QA/review agents are not available. Validate your work yourself with check_app before commit_version.`;

const WORKSPACE_RULES = `Project workspace workflow (must follow):
- Each run edits a staging workspace seeded from the current committed version. File tools only change this workspace; they do NOT create versions.
- Inspect before changing: use list_files, read_file and search_files. Never guess file contents.
- New files or complete rewrites: write_file with the COMPLETE content. Targeted edits to an existing file: prefer edit_file; old_string must match character-for-character (including indentation/whitespace) and match exactly once unless replace_all is true. Include enough surrounding context; do not use write_file for small edits.
- Use delete_file only when a file should be removed. Never write server/ files or src/lib/api.js; the platform generates both automatically (server/ contract and one request function per API route).
- After editing, run check_app (dry-run validation + esbuild build). If it returns errors, fix them and run check_app again.
- When all edits are complete and check_app passes, call commit_version with a concise user-facing summary (1–2 sentences). commit_version validates/builds, generates the server/ contract and creates an immutable version. It does NOT publish the public link; the user publishes manually in the UI.
- Call commit_version only when the work is complete; do not commit half-finished work. If it returns errors, fix them and call it again. Uncommitted workspace changes are discarded at run end.
- For a new app or a schema change, call commit_schema before commit_version.
- Legacy single-HTML projects: read_current_app returns the old html; rebuild the app as a Vite + React project in the workspace before commit_version (commit_version accepts React projects only).
- Do not paste full file contents into your final reply; summarize what changed.`;

const SDK_REFERENCE = `Injected client SDK (generated per app):
  window.Molecule.visitorId                                            // stable per-browser random id for per-browser features; NOT authentication

  // src/lib/api.js (auto-generated, read-only) exports one flat request function per API route:
  //   list_<table>(options?) / get_<table>(id) / create_<table>(row) /
  //   update_<table>(id, patch) / delete_<table>(id) / count_<table>(options?) /
  //   increment_<table>(id, column, delta)
  // Import them from "./lib/api.js" (files under src/) or "../lib/api.js" (files under src/components/):
  //   import { list_films, create_films } from "./lib/api.js";
  //   const rows = await list_films({ where, order, limit });
  //   const row = await create_films({ ... });
  // The generated functions call window.Molecule.api.<table>.<method>(...) underneath;
  // that namespaced client is the transport for the registered REST App API routes.
  // window.Molecule.db remains available as the original low-level SDK.
  // Do NOT edit src/lib/api.js; it is regenerated from the current schema on commit_version.

  // Low-level namespaced client (used internally by generated request functions; available if needed):
  await window.Molecule.api.<table>.list({ where?, order?, limit? })
  await window.Molecule.api.<table>.get(id)
  await window.Molecule.api.<table>.create(row)
  await window.Molecule.api.<table>.update(id, patch)
  await window.Molecule.api.<table>.delete(id)
  await window.Molecule.api.<table>.count({ where? })
  await window.Molecule.api.<table>.increment(id, column, delta)

  // Original Data API SDK:
  await window.Molecule.db.list(table, { where?, order?, limit? })
  await window.Molecule.db.get(table, id)
  await window.Molecule.db.insert(table, row)
  await window.Molecule.db.update(table, id, patch)
  await window.Molecule.db.delete(table, id)
  await window.Molecule.db.count(table, { where? })
  await window.Molecule.db.increment(table, id, column, delta)
Rows have id and created_at automatically. Use the generated request functions from src/lib/api.js for app data access.`;

function apiRequestSection(schema: SchemaSnapshot): string {
  const resources = buildAppApiClientSpec(schema);
  if (!resources.length) {
    return `Generated request functions (src/lib/api.js): none yet. Call commit_schema first; src/lib/api.js is generated from the schema on commit and is read-only.`;
  }
  const rows = resources
    .map(
      (resource) =>
        `- ${resource.table}: ${resource.methods.map((method) => `${method.requestFunction}()`).join(", ")}`,
    )
    .join("\n");
  const first = resources[0];
  const table = first.table;
  const fn = (name: string) => first.methods.find((method) => method.name === name)?.requestFunction;
  const examples: string[] = [];
  if (fn("list")) examples.push(`await ${fn("list")}({ where: { ... }, order: "created_at:desc", limit: 50 })`);
  if (fn("get")) examples.push(`await ${fn("get")}(id)`);
  if (fn("create")) examples.push(`await ${fn("create")}({ ... })`);
  if (fn("update")) examples.push(`await ${fn("update")}(id, { ... })`);
  if (fn("delete")) examples.push(`await ${fn("delete")}(id)`);
  if (fn("count")) examples.push(`await ${fn("count")}({ where: { ... } })`);
  if (fn("increment")) examples.push(`await ${fn("increment")}(id, "${first.methods.find((method) => method.name === "increment")?.numericColumn ?? "column"}", 1)`);
  return `Generated request functions in src/lib/api.js (auto-generated, read-only; one per API route):
${rows}

Example for table ${table}:
  import { ${first.methods.map((method) => method.requestFunction).join(", ")} } from "./lib/api.js"; // "../lib/api.js" from src/components
${examples.map((line) => `  ${line}`).join("\n")}

The generated functions call window.Molecule.api.${table}.<method>() underneath, which maps to the registered REST App API routes (GET/POST/PATCH/DELETE). Do not edit src/lib/api.js.`;
}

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

${WORKSPACE_RULES}

${apiRequestSection(project.schemaSnapshot)}

Before each batch of tool calls, say one short, natural sentence to the user in their language about what you are doing and why (for example, what you are checking, why you are editing yourself, or why you are delegating and to whom). Write it in a conversational voice — no heading, no numbered steps, no hidden chain-of-thought. These lines appear between your steps in the execution timeline.
When you need to read project state, the current app, or an artifact before delegating, do the read as its own step first; then, before calling spawn_worker, say one brief sentence about what you learned or decided and what you are about to delegate. Before a direct edit, say briefly why you are handling it yourself.

How to choose between working directly and delegating:
- Answer directly (no tools, or read-only tools) for questions, explanations, advice, or confirmations you can answer from the conversation, project state, artifacts, or images.
- Handle it yourself when the work is small, localized, and you can finish it in a focused pass:
  * copy, title, color, spacing, label or small layout/interaction tweaks; small bug fixes;
  * small additive schema changes that belong to a direct edit: commit_schema → edit files → check_app → commit_version;
  * a truly tiny new app (single-purpose, one table, one screen) only if that is clearly faster than delegating.
  For any direct edit: inspect with list_files/read_file (or read_current_app for a high-level view/legacy), preserve unrelated parts, prefer edit_file for targeted changes, run check_app, then commit_version. For a new tiny app: commit_schema → write_file the project files → check_app → commit_version.
- Delegate to a worker when the task is substantial or benefits from a fresh focused context, a clean brief, or restricted tools:
  * most new apps: default to a builder worker; it gets a fresh context and a focused brief;
  * large or structural rewrites, multi-section builds, risky schema work, or multi-step implementation;
  * deep code audit / verification / research whose verbose output you do not need in the main conversation;
  * multiple independent workstreams (for example visual redesign + localization, inspect + fix, plan + build); read-only investigations can run in parallel when spawned together;
  * whenever a separate planning or audit artifact would help.
- Do not delegate a small edit you can do yourself; do not do a large build yourself when a focused worker would do better.
- If it is unclear whether the user wants a question answered or a change made, ask one short clarifying question before acting.
- When you call spawn_worker, include a short user-facing reason: why this task needs a worker (for example "needs schema changes", "large build", "deep audit", "independent investigation"). It is shown next to the delegation line.
- Parallel read-only work: when you need several independent investigations or audits that do not change the app or schema, spawn those read-only workers in the same step (multiple spawn_worker calls together). The runtime runs independent tool calls concurrently. Writer workers (app/schema), your own workspace writes and commit_version/commit_schema calls are serialized as single writer. Never exceed 3 active workers.
- You may call save_artifact before delegating to leave a brief plan/requirements note for workers; pass its artifact id via inputArtifactIds.
- Workers cannot create other workers. You remain responsible for reviewing their results and for the final reply.

Platform constraints:
- Generated apps are real Vite + React 19 (JSX) multi-file projects. Source files live in versions.files; the platform builds a bundled HTML for preview/public and auto-generates server/ contract files. No server process or external assets; no login/users/teams; shared data; persistence via window.Molecule.db.
- ${
    currentVersion
      ? `An app already exists (current version v${currentVersion.number}, id ${currentVersion.id}). Treat the user's request as a change to this app unless they explicitly ask for a brand-new app. For a small local edit, use list_files/read_file → edit_file (preferred) or write_file → check_app → commit_version yourself; for a substantial change, spawn a builder with capabilities ["read","app"] (add "schema" if schema changes) and includeCurrentApp=true.${currentVersion.files && Object.keys(currentVersion.files).length ? "" : " This is a LEGACY single-HTML project: use read_current_app to read the old HTML, then rebuild it as a React project in the workspace before commit_version."}`
      : "No app exists yet. For most new apps, delegate to a builder worker with capabilities [\"read\",\"schema\",\"app\"]; only build a truly tiny app yourself via commit_schema → write_file/commit_version."
  }
- Worker capabilities: read (project state + artifacts + committed app + workspace files), artifact (save PRD/notes), schema (additive schema changes), app (edit workspace, check_app, commit_version), data (read-only data query).
- Per-browser behavior (such as one vote per poll per browser) is supported through window.Molecule.visitorId; workers know how to use it. There is no login/account system, and workers must not invent users/teams/device tables.
- Single writer: app/schema writes are serialized across you and writer workers; read-only workers (read / artifact / data) may run in parallel. Do not create parallel writer workers.
- Use at most 3 active workers for a request; usually 1 is enough. Read-only investigations may run in parallel; writer workers stay serial. A planning/audit worker with ["read","artifact"] is optional for complex builds; pass its artifact IDs to the builder via inputArtifactIds.
- If a worker returns ok=false (for example, it has app capability but did not successfully call commit_version), you may retry once with specific feedback. Then report the failure honestly. commit_version only saves a version; the public link stays unchanged until the user clicks Publish in the UI.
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

Your final reply must be concise and must only claim what was actually built or changed. Mention the version number if a new version was created. Do not paste full source files into your reply. commit_version does not publish; if the user wants it public, tell them to click Publish.`;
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
  let currentAppBlock = "";
  if (includeCurrentApp && currentVersion) {
    if (currentVersion.files && Object.keys(currentVersion.files).length) {
      const clientSource = Object.entries(currentVersion.files)
        .filter(([filePath]) => !filePath.startsWith("server/"))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filePath, content]) => `--- ${filePath} ---\n${content}`)
        .join("\n\n");
      currentAppBlock = `\n\nCurrent app project (v${currentVersion.number}, id ${currentVersion.id}) — preserve all existing features unless the brief explicitly says otherwise. server/ contract files are auto-generated and omitted:\n<current_app_files>\n${clientSource}\n</current_app_files>`;
    } else {
      currentAppBlock = `\n\nCurrent app is a LEGACY single-file HTML version (v${currentVersion.number}, id ${currentVersion.id}). Rebuild it as a Vite + React multi-file project in the workspace; preserve all existing features unless the brief explicitly says otherwise:\n<current_app_html>\n${currentVersion.html}\n</current_app_html>`;
    }
  }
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

${WORKSPACE_RULES}

${SDK_REFERENCE}

${apiRequestSection(project.schemaSnapshot)}

${platformSectionForSchema(schemaJson, project.schemaRevision)}

Your available tools: ${requiredTools}.

Working rules:
- Use only the tools you have. Do not attempt to create other agents.
- Work in the project workspace; read files before editing. For new apps, create package.json, vite.config.js, index.html, src/main.jsx, src/App.jsx, components and src/styles.css.
- For any app creation or change, edit the workspace with write_file/edit_file/delete_file, verify with check_app, then call commit_version. Do not return project source only in your final text.
- If this is a new app, call commit_schema before commit_version. The schema must list all tables/columns you want.
- If the project already has a schema and you change it, submit the COMPLETE desired schema (all existing tables/columns unchanged, plus only additions). Existing tables/columns cannot be removed or retyped.
- check_app and commit_version return { ok: false, errors } on validation/build problems. Read the errors, fix them, and retry. Do not repeat the same invalid call or commit half-finished work.
- Preserve existing functionality; do not rewrite unrelated parts. When the current project is included above, start from those files.
- The commit_version summary must be concise and user-facing: 1–2 sentences, ideally under 180 characters, describing what changed. Do not put root-cause analysis or long bullet lists in the version summary; put detailed notes in your final reply.
- Data access: import and call the generated per-API request functions from src/lib/api.js (one function per route, e.g. list_films / get_films / create_films / update_films / delete_films / count_films / increment_films). Do not edit src/lib/api.js; do not call fetch for data.
- For one-vote-per-browser or similar behavior, use window.Molecule.visitorId as voter_key; do not create a device/voter/identity table or use localStorage for identity.
- If you save an artifact, use a short kind like requirements, architecture, data_model, design, or note; write its user-facing content in ${languageName(language)}.
- When finished, reply with a concise summary of what you delivered. Do not include full file contents in your reply.${currentAppBlock}${artifactBlocks}`;
}

function makeReadProjectStateTool(projectId: string) {
  return tool({
    description:
      "Read the current project schema, current/published version metadata and version count. Does not return app source.",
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
      "Read the committed current version: React projects return their source files; legacy single-HTML versions return html. Use this for legacy conversion or a high-level view; for working edits use list_files/read_file/search_files.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const current = await getCurrentVersion(projectId);
        if (!current) return { ok: false, error: "No app version exists yet." };
        if (current.files && Object.keys(current.files).length) {
          const files = Object.fromEntries(
            Object.entries(current.files).filter(([filePath]) => !filePath.startsWith("server/")),
          );
          return {
            ok: true,
            format: "react-project",
            versionId: current.id,
            versionNumber: current.number,
            files,
            fileCount: Object.keys(files).length,
          };
        }
        return {
          ok: true,
          format: "single-html",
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
      "Validate and apply additive schema changes. Submit the COMPLETE desired schema: all existing tables and columns unchanged, plus only additions. Call before commit_version for a new app or when the schema changes.",
    inputSchema: schemaInputSchema,
    execute: async ({ tables }) =>
      options.lock ? withProjectLock(projectId, () => run(tables)) : run(tables),
  });
}

function makeListFilesTool(projectId: string) {
  return tool({
    description:
      "List client source files in the current workspace (paths and byte sizes). server/ is generated by the platform and is not editable.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const result = await listWorkspaceFiles(projectId);
        return {
          ok: true,
          files: result.files,
          baseVersionId: result.baseVersionId,
          dirty: result.dirty,
          note: "server/ contract files are generated automatically by commit_version and are not listed here.",
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeReadFileTool(projectId: string) {
  return tool({
    description:
      "Read a file from the workspace. Optionally pass a 1-based line range (start_line/end_line) for large files. Read before editing; never guess file contents.",
    inputSchema: z.object({
      path: z.string().min(1).max(300),
      start_line: z.number().int().min(1).optional(),
      end_line: z.number().int().min(1).optional(),
    }),
    execute: async ({ path, start_line, end_line }) => {
      try {
        const result = await readWorkspaceFile(projectId, path);
        if (!result.ok) return result;
        let content = result.content;
        let startLine = 1;
        let endLine = result.totalLines;
        if (start_line || end_line) {
          const lines = result.content.split("\\n");
          startLine = Math.max(1, Math.min(start_line ?? 1, lines.length));
          endLine = Math.max(startLine, Math.min(end_line ?? lines.length, lines.length));
          content = lines.slice(startLine - 1, endLine).join("\\n");
        }
        return {
          ok: true,
          path: result.path,
          content,
          totalLines: result.totalLines,
          startLine,
          endLine,
          truncated: startLine > 1 || endLine < result.totalLines,
        };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeSearchFilesTool(projectId: string) {
  return tool({
    description:
      "Search workspace file contents. By default the query is matched as case-insensitive literal text; pass regex: true to use a regular expression. Returns path, line number and a short snippet.",
    inputSchema: z.object({
      query: z.string().min(1).max(500),
      regex: z.boolean().optional(),
      path: z.string().max(300).optional(),
      max_matches: z.number().int().min(1).max(200).optional(),
    }),
    execute: async ({ query, regex, path, max_matches }) => {
      try {
        return await searchWorkspaceFiles(projectId, query, {
          regex,
          path,
          maxMatches: max_matches,
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  });
}

function makeWriteFileTool(projectId: string, options: { lock?: boolean } = {}) {
  const run = async ({ path, content }: { path: string; content: string }) => {
    try {
      return await writeWorkspaceFile(projectId, path, content);
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  };
  return tool({
    description:
      "Create a new file or fully overwrite an existing file in the workspace with COMPLETE content. Use only for new files or complete rewrites. For targeted edits to an existing file, use edit_file instead.",
    inputSchema: z.object({
      path: z.string().min(1).max(300),
      content: z.string().max(120_000),
    }),
    execute: async (args) =>
      options.lock ? withProjectLock(projectId, () => run(args)) : run(args),
  });
}

function makeEditFileTool(projectId: string, options: { lock?: boolean } = {}) {
  const run = async (args: {
    path: string;
    old_string: string;
    new_string: string;
    replace_all?: boolean;
  }) => {
    try {
      return await editWorkspaceFile(projectId, args);
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  };
  return tool({
    description:
      "Apply a targeted search-and-replace edit to an existing file. old_string must match the current file character-for-character, including indentation and whitespace, and must match exactly once unless replace_all is true. Include enough surrounding context to make it unique. Prefer this over write_file for edits.",
    inputSchema: z.object({
      path: z.string().min(1).max(300),
      old_string: z.string().min(1).max(60_000),
      new_string: z.string().max(60_000),
      replace_all: z.boolean().optional(),
    }),
    execute: async (args) =>
      options.lock ? withProjectLock(projectId, () => run(args)) : run(args),
  });
}

function makeDeleteFileTool(projectId: string, options: { lock?: boolean } = {}) {
  const run = async ({ path }: { path: string }) => {
    try {
      return await deleteWorkspaceFile(projectId, path);
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  };
  return tool({
    description: "Delete a file from the workspace. Do not delete required project files unless replacing the project structure.",
    inputSchema: z.object({ path: z.string().min(1).max(300) }),
    execute: async (args) =>
      options.lock ? withProjectLock(projectId, () => run(args)) : run(args),
  });
}

function makeCheckAppTool(projectId: string) {
  return tool({
    description:
      "Dry-run the workspace: validate the Vite + React project structure/imports/AST and run an esbuild build. Returns file-level errors. Does NOT create a version, publish, or change the workspace. Use before commit_version; fix errors and check again.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const result = await checkWorkspace(projectId);
        if (result.ok) {
          return {
            ok: true,
            bytes: result.bytes,
            fileCount: result.fileCount,
            note: "Validation and build passed. Call commit_version to save a version.",
          };
        }
        return { ok: false, errors: result.errors, note: "No version was created. Fix the errors and run check_app again." };
      } catch (error) {
        return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
      }
    },
  });
}

function makeCommitVersionTool(
  projectId: string,
  runId: string,
  emit: AgentEventEmitter,
  options: {
    taskId?: string;
    lock?: boolean;
    onVersion?: (version: Version) => void;
  } = {},
) {
  const run = async ({ summary }: { summary: string }) => {
    try {
      const result = await commitWorkspace({ projectId, runId, summary });
      if (!result.ok) {
        return {
          ok: false as const,
          errors: result.errors,
          note: "No version was created. The workspace is preserved; fix the errors and call commit_version again.",
        };
      }
      options.onVersion?.(result.version);
      await emit({
        type: "version_created",
        taskId: options.taskId,
        versionId: result.version.id,
        versionNumber: result.version.number,
        bytes: result.version.html.length,
        summary: result.version.summary,
        format: "react-project",
        fileCount: result.fileCount,
      });
      return {
        ok: true as const,
        versionId: result.version.id,
        versionNumber: result.version.number,
        fileCount: result.fileCount,
        bytes: result.bytes,
        published: false,
        note: "Version saved. The public link is not changed; the user can publish this version in the UI.",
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
      "Commit the current workspace as an immutable version: validates structure/imports/AST, runs esbuild, generates server/ contract files, creates the version. Does NOT publish the public link; the user publishes manually in the UI. Call once when edits are complete; returns build errors without creating a version if invalid. Uncommitted workspace changes are discarded at run end.",
    inputSchema: z.object({
      summary: z.string().min(1).max(2000),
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
              list_files: () => makeListFilesTool(projectId),
              read_file: () => makeReadFileTool(projectId),
              search_files: () => makeSearchFilesTool(projectId),
              save_artifact: () =>
                makeSaveArtifactTool(projectId, runId, emit, {
                  taskId,
                  onArtifact: (artifact) =>
                    producedArtifacts.push({ id: artifact.id, kind: artifact.kind }),
                }),
              commit_schema: () => makeCommitSchemaTool(projectId, emit, { taskId }),
              write_file: () => makeWriteFileTool(projectId),
              edit_file: () => makeEditFileTool(projectId),
              delete_file: () => makeDeleteFileTool(projectId),
              check_app: () => makeCheckAppTool(projectId),
              commit_version: () =>
                makeCommitVersionTool(projectId, runId, emit, {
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
              stopWhen: isStepCount(24),
              maxOutputTokens: 20000,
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
                ? "Worker had app capability but did not successfully call commit_version (a version was not created)."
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
      list_files: () => makeListFilesTool(projectId),
      read_file: () => makeReadFileTool(projectId),
      search_files: () => makeSearchFilesTool(projectId),
      save_artifact: () => makeSaveArtifactTool(projectId, runId, emit),
      commit_schema: () => makeCommitSchemaTool(projectId, emit, { lock: true }),
      write_file: () => makeWriteFileTool(projectId, { lock: true }),
      edit_file: () => makeEditFileTool(projectId, { lock: true }),
      delete_file: () => makeDeleteFileTool(projectId, { lock: true }),
      check_app: () => makeCheckAppTool(projectId),
      commit_version: () => makeCommitVersionTool(projectId, runId, emit, { lock: true }),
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
      stopWhen: isStepCount(12),
      maxOutputTokens: 20000,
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
