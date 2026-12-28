import { ToolLoopAgent, generateText, isStepCount, tool } from "ai";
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

/**
 * Agent loop safety budgets. AI SDK agents loop until a stop condition; without
 * a cap a malformed tool loop could run forever. These are configurable and
 * generous by default, and are disclosed to the agents in their instructions.
 */
function readStepBudget(envName: string, fallback: number): number {
  const raw = process.env[envName];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 4 ? Math.floor(parsed) : fallback;
}

const LEAD_STEP_BUDGET = readStepBudget("MILO_LEAD_MAX_STEPS", 30);
const WORKER_STEP_BUDGET = readStepBudget("MILO_WORKER_MAX_STEPS", 40);
const QA_STEP_BUDGET = readStepBudget("MILO_QA_MAX_STEPS", 20);

function languageName(language: "en" | "zh"): string {
  return language === "zh" ? "Simplified Chinese" : "English";
}

function appLanguageCode(language: "en" | "zh"): string {
  return language === "zh" ? "zh-CN" : "en";
}

const PLATFORM_RULES = `Platform rules (must follow):
- Generated apps are real Vite + React 19 (JSX) multi-file projects. The platform builds them with esbuild and serves the built HTML in a sandboxed iframe (allow-scripts allow-forms; CSP blocks real form submissions and network); the source files are stored in the version and shown in the code panel.
- Required project structure (new projects: app/ is the Vite root — no frontend/ or server/ layer):
  * app/package.json — dependencies: react, react-dom; devDependencies may include only vite, @vitejs/plugin-react, typescript, @types/react, @types/react-dom; scripts: dev/build/preview.
  * app/vite.config.js — uses @vitejs/plugin-react (for the standalone Vite project; the platform build uses esbuild).
  * app/index.html — complete HTML with <div id="root"></div> and <script type="module" src="/src/main.jsx"></script>; set html lang.
  * app/src/main.jsx — imports React, createRoot from react-dom/client, imports "./styles.css", renders <App />.
  * app/src/App.jsx — main UI; split the UI into at least one additional component under app/src/components/.
  * app/src/styles.css — all styling in plain CSS (no Tailwind, CSS frameworks or external fonts).
  * app/src/api/request.js — generated by the platform (one flat request function per API route); read-only, do NOT write it. Import its functions in app code: './api/request.js' from src/ files, '../api/request.js' from src/components/.
  * app/src/api/{api.md,openapi.json,schema.json} — generated interface documentation/contract at commit; do NOT write them.
  * There is NO standalone server/ or frontend/ layer for new projects; the backend runtime is platform-managed (registered App API + Data API).
  Existing projects with the earlier app/frontend layout or the legacy root layout (package.json + src/ + server/) keep their current layout; do not restructure them unless asked.
- Allowed runtime imports: react, react-dom, react-dom/client, react/jsx-runtime, react/jsx-dev-runtime, and local relative modules. vite.config.js may import vite and @vitejs/plugin-react. No other npm packages; no CDN; no external URLs or assets. Everything visual must be CSS/SVG/data URIs generated in the project.
- No arbitrary server code and no standalone server folder. The platform generates the API layer inside the app project at app/src/api/ (request.js + api.md + openapi.json + schema.json); do not write those generated files. The backend runtime is the platform registered App API + Data API + per-app Postgres schema. Older projects keep their existing app/frontend/src/api/ or server/ contract paths.
- No login, signup, users, teams, accounts, sessions, or roles. All visitors share one dataset. Do not create users/teams/auth/device/voter/identity tables.
- Per-browser behavior (for example one vote per poll per browser) must use the injected window.Molecule.visitorId as a value (for example a voter_key column in a votes table). Do not use localStorage, cookies, or a shared "device" row for identity. visitorId is not authentication.
- Data access: import and call the generated flat request functions from \`app/src/api/request.js\` (older layouts: \`app/frontend/src/api/request.js\` or \`src/lib/api.js\`) — one function per registered API route, e.g. \`list_films(options?)\`, \`get_films(id)\`, \`create_films(row)\`, \`update_films(id, patch)\`, \`delete_films(id)\`, \`count_films(options?)\`, \`increment_films(id, column, delta)\`. The file is generated by the platform and is read-only; do not edit or overwrite it. Underlying namespaced client (\`window.Molecule.api.<table>.<method>\`) and original low-level SDK (\`window.Molecule.db\`) remain available, but app components should use the generated request functions. Do NOT call fetch for data; do NOT use localStorage, sessionStorage, indexedDB, cookies, fetch, XMLHttpRequest, WebSocket, EventSource, eval, new Function, dynamic import(), or access parent/top/document.cookie.
- Do not include your own Content-Security-Policy meta tag; the host injects CSP and the SDK.
- Keep the project reasonable: at most 30 files, 120k characters per file, 400k total. Complete interactive, responsive UI; no placeholders; no dead code.
- Data schema is additive-only: existing tables and columns cannot be removed or have their types changed.
- Data model limits: at most 4 tables, 8 columns each. Allowed column types: text, integer, number, boolean, timestamp. Table/column names: lower snake_case. Do not declare id or created_at; the runtime adds "id" (uuid string) and "created_at" (timestamptz ISO string) automatically.
- No foreign keys and no database constraints beyond the platform defaults.
- Tests are part of the deliverable: every new project must include at least one unit test under app/tests/*.test.js (legacy: tests/*.test.js) using Node's built-in node:test and node:assert/strict. Tests may import only node:test, node:assert and relative project modules (pure logic; no React/DOM/network/fs/process/eval). check_app / commit_version bundle and run these tests; failures block the version. For data apps test reducers/validation/helpers; for 2048 test fixed-board directions, merges and canMove.
- For 2048-style games, implement movement as a pure exported function move(board, direction) or moveBoard(board, direction) in app/src/ (4x4 number board; direction "left"|"right"|"up"|"down"). check_app runs an independent fixed-board acceptance test: right must move tiles right (row unchanged), down must move tiles down (column unchanged), left/up accordingly; the common bug is swapping right/down rotation mapping. UI keyboard mapping must match: ArrowRight -> right, ArrowDown -> down.
- 2048 best-score persistence is also verifier-gated: show the best score with a clear label (最高分 / Best score); load the highest persisted row (e.g. list_best_score({ order: "score:desc", limit: 1 })); the best-score table must keep exactly ONE row (create once while guarding against concurrent/fast moves, then update that same row); rapid input must coalesce writes to the latest value (do not queue one write per move) so the DB catches up within a couple of seconds; releasing the page and reloading must show the same best score. check_app/commit_version run a persistence acceptance test with simulated network latency, 40 rapid arrow presses and a simulated refresh; multiple rows, UI != persisted value, or refresh regression fail the gate.
- AI QA/review agents are not available, but check_app/commit_version automatically run generated unit tests, a 2048 fixed-board direction acceptance check, and a headless runtime smoke test: the built app is mounted in jsdom with a mock SDK, a few arrow-key and safe-button interactions are executed, and any uncaught runtime error fails the check. This catches runtime crashes that a successful build does not. Treat smoke-test errors as bugs: fix them and re-run check_app before commit_version. A passing smoke test is not a full E2E test; also review logic and edge cases yourself.`;

const WORKSPACE_RULES = `Project workspace workflow (must follow):
- Each run edits a staging workspace seeded from the current committed version. File tools only change this workspace; they do NOT create versions.
- Inspect before changing: use list_files, read_file and search_files. Never guess file contents.
- New files or complete rewrites: write_file with the COMPLETE content. Targeted edits to an existing file: prefer edit_file; old_string must match character-for-character (including indentation/whitespace) and match exactly once unless replace_all is true. Include enough surrounding context; do not use write_file for small edits.
- Use delete_file only when a file should be removed. Never write server/, app/server/ or the generated api.js (new layout: app/src/api/request.js); the platform generates the interface layer (request.js + api.md + openapi.json + schema.json) automatically.
- After editing, run check_app (dry-run validation + esbuild build + generated unit tests + 2048 direction acceptance + 2048 persistence acceptance + headless runtime smoke). If it returns errors, fix them and run check_app again. A new project's first commit requires at least one test in app/tests/*.test.js; write tests for the core logic (e.g. 2048 directions/merges, reducers, persistence helpers) before check_app. Do not commit while any test, direction or smoke check fails; fix the cause, never delete tests or weaken assertions to make them pass.
- When all edits are complete and check_app passes (unit tests + 2048 direction acceptance + runtime smoke), call commit_version with a concise user-facing summary (1–2 sentences). commit_version validates/builds, runs the same tests/acceptance/smoke, generates the interface layer/contract and creates an immutable version; any failure blocks the version. It does NOT publish the public link; the user publishes manually in the UI.
- Call commit_version only when the work is complete; do not commit half-finished work. If it returns errors, fix them and call it again. Uncommitted workspace changes are discarded at run end.
- For a new app or a schema change, call commit_schema before commit_version.
- Legacy single-HTML projects: read_current_app returns the old html; rebuild the app as a Vite + React project in the workspace before commit_version (commit_version accepts React projects only).
- Do not paste full file contents into your final reply; summarize what changed.`;

const SDK_REFERENCE = `Injected client SDK (generated per app):
  window.Molecule.visitorId                                            // stable per-browser random id for per-browser features; NOT authentication

  // app/src/api/request.js (older layouts: app/frontend/src/api/request.js or src/lib/api.js; auto-generated, read-only) exports one flat request function per API route:
  //   list_<table>(options?) / get_<table>(id) / create_<table>(row) /
  //   update_<table>(id, patch) / delete_<table>(id) / count_<table>(options?) /
  //   increment_<table>(id, column, delta)
  // Import them from "./lib/api.js" (files under src/) or "../lib/api.js" (files under src/components/):
  //   import { list_films, create_films } from "./api/request.js";
  //   const rows = await list_films({ where, order, limit });
  //   const row = await create_films({ ... });
  // The generated functions call window.Molecule.api.<table>.<method>(...) underneath;
  // that namespaced client is the transport for the registered REST App API routes.
  // window.Molecule.db remains available as the original low-level SDK.
  // Do NOT edit the generated api.js; it is regenerated from the current schema on commit_version.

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
    return `Generated request functions (app/src/api/request.js; older layouts: app/frontend/src/api/request.js or src/lib/api.js): none yet. Call commit_schema first; the generated interface layer is created from the schema on commit and is read-only.`;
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
  return `Generated request functions in app/src/api/request.js (older layouts: app/frontend/src/api/request.js or src/lib/api.js; auto-generated, read-only; one per API route):
${rows}

Example for table ${table}:
  import { ${first.methods.map((method) => method.requestFunction).join(", ")} } from "./api/request.js"; // "../api/request.js" from src/components
${examples.map((line) => `  ${line}`).join("\n")}

The generated functions call window.Molecule.api.${table}.<method>() underneath, which maps to the registered REST App API routes (GET/POST/PATCH/DELETE). Do not edit the generated api.js.`;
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

You are a player-coach: you can do the work yourself and you can delegate to workers. You own the final reply and the version. You have up to ${LEAD_STEP_BUDGET} model steps in this run (configured by MILO_LEAD_MAX_STEPS); a worker gets its own budget of up to ${WORKER_STEP_BUDGET} steps. Choose direct work or delegation based on what will finish reliably within budget — do not run out of steps with the work uncommitted.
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
  * a small new app (single-purpose, one table, one screen, few files) if you can finish it reliably within your step budget; larger new apps are usually faster and safer with a worker that has a fresh context and its own step budget.
  For any direct edit: inspect with list_files/read_file (or read_current_app for a high-level view/legacy), preserve unrelated parts, prefer edit_file for targeted changes, run check_app, then commit_version. For a new tiny app: commit_schema → write_file the project files → check_app → commit_version.
- Delegate to a worker when the task is substantial or benefits from a fresh focused context, a clean brief, or restricted tools:
  * most new apps: default to a builder worker; it gets a fresh context, a focused brief and its own step budget;
  * large or structural rewrites, multi-section builds, risky schema work, or multi-step implementation;
  * deep code audit / verification / research whose verbose output you do not need in the main conversation;
  * multiple independent workstreams (for example visual redesign + localization, inspect + fix, plan + build); read-only investigations can run in parallel when spawned together;
  * whenever a separate planning or audit artifact would help.
- Do not delegate a small edit you can do yourself; do not do a large build yourself when a focused worker would do better.
- Dynamic stage tools (you choose per turn — do NOT blindly run a fixed Plan→Build→QA sequence):
  * plan_stage — requirements analysis & solution design (optional). Call it before coding for a new app, or when a change is ambiguous/substantial; skip it for a targeted bug fix unless requirements are unclear. The Plan agent registers its own artifact (agent-chosen kind/title) with acceptance criteria and returns it; pass key criteria to workers and to qa_stage (plan_artifact_id).
  * qa_stage — independent QA (separate agent, restricted tools: only adds app/tests/qa-*.test.js and app/tests/e2e/qa-*.json; cannot edit app source/delete tests/commit). QA registers its own QA report artifact via save_artifact (kind/title chosen by QA). Use scope "full" for a new app/substantive change and "targeted" with focus/acceptance for a bug fix or small change. It runs check_app (unit tests + QA E2E + platform gates); on pass the platform commits the QA tests automatically; on failure it returns concrete errors — fix the app (or delegate), never delete/weaken QA tests, then call qa_stage again. Never claim "QA passed/verified" unless qa_stage returned ok.
  * Playbooks by intent:
    - New app / major feature: plan_stage → build (direct or workers) → qa_stage(full) → commit_version → finalize.
    - Follow-up bug fix / iteration: diagnose (read/search/reproduce using conversation, current app, prior Plan/QA artifacts and user report) → fix (direct or worker) → qa_stage(targeted, focus on the reported bug + regression-sensitive paths) → commit_version → finalize. Do NOT force a full Plan/Build rebuild; reuse prior artifacts and QA tests. A behavior bug fix/feature should normally call qa_stage(targeted); skipping QA is only acceptable for purely cosmetic changes (the platform will mark the version as not independently QA-verified).
    - Pure question / publish failure / rollback guidance: answer or act with read tools; no plan_stage/qa_stage unless code changes.
    - Tiny copy/label tweak: direct edit → check_app → commit_version; qa_stage optional (the platform will mark the version unverified if skipped).
  * Guardrails (platform-enforced, not suggestions): commit_version always runs build/tests/platform acceptance/smoke; QA tests cannot be weakened; if a new version is produced without a passing qa_stage, the final reply is automatically marked as not independently QA-verified; QA stage may not edit app source or commit.
- If it is unclear whether the user wants a question answered or a change made, ask one short clarifying question before acting.
- When you call spawn_worker, include a short user-facing reason: why this task needs a worker (for example "needs schema changes", "large build", "deep audit", "independent investigation"). It is shown next to the delegation line.
- Parallel read-only work: when you need several independent investigations or audits that do not change the app or schema, spawn those read-only workers in the same step (multiple spawn_worker calls together). The runtime runs independent tool calls concurrently. Writer workers (app/schema), your own workspace writes and commit_version/commit_schema calls are serialized as single writer. Never exceed 3 active workers.
- Artifacts are agent-registered: when you (or a worker/Plan/QA agent) produce a meaningful intermediate deliverable, register it with save_artifact. You choose type = file type (markdown/json/text/code/html/csv; use "markdown" for prose/reports), name = human-readable artifact name in the user's language, and content. The Artifacts tab shows type + name. Pass the artifact id via inputArtifactIds when handing it to workers.
- Workers cannot create other workers. You remain responsible for reviewing their results and for the final reply.

Platform constraints:
- Generated apps are real Vite + React 19 (JSX) multi-file projects. Source files live in versions.files; the platform builds a bundled HTML for preview/public and auto-generates server/ contract files. No server process or external assets; no login/users/teams; shared data; persistence via window.Molecule.db.
- ${
    currentVersion
      ? `An app already exists (current version v${currentVersion.number}, id ${currentVersion.id}). Treat the user's request as a change to this app unless they explicitly ask for a brand-new app. For a small local edit, use list_files/read_file → edit_file (preferred) or write_file → check_app → commit_version yourself; for a substantial change, spawn a builder with capabilities ["read","app"] (add "schema" if schema changes) and includeCurrentApp=true.${currentVersion.files && Object.keys(currentVersion.files).length ? "" : " This is a LEGACY single-HTML project: use read_current_app to read the old HTML, then rebuild it as a React project in the workspace before commit_version."}`
      : "No app exists yet. For most new apps, delegate to a builder worker with capabilities [\"read\",\"schema\",\"app\"]; only build a truly tiny app yourself via commit_schema → write_file/commit_version."
  }
- Worker capabilities: read (project state + artifacts + committed app + workspace files), artifact (save PRD/notes), schema (additive schema changes), app (edit workspace, check_app, commit_version), data (read-only data query). A worker with mode:"qa" is an independent QA tester: it may only add app/tests/qa-*.test.js and run check_app; it does not commit and must not edit app source.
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
  artifacts: Array<{ type: string; name?: string | null; id: string; content: string }>;
  currentVersion: Version | null;
  includeCurrentApp: boolean;
  language: "en" | "zh";
  originalRequest?: string;
  planText?: string;
}): string {
  const { project, spec, artifacts, currentVersion, includeCurrentApp, language, originalRequest, planText } = input;
  const schemaJson = JSON.stringify(project.schemaSnapshot, null, 2);
  let currentAppBlock = "";
  if (includeCurrentApp && currentVersion) {
    if (currentVersion.files && Object.keys(currentVersion.files).length) {
      const clientSource = Object.entries(currentVersion.files)
        .filter(
          ([filePath]) =>
            !filePath.startsWith("server/") &&
            !filePath.startsWith("app/server/") &&
            !filePath.startsWith(".atoms/"),
        )
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filePath, content]) => `--- ${filePath} ---\n${content}`)
        .join("\n\n");
      currentAppBlock = `\n\nCurrent app project (v${currentVersion.number}, id ${currentVersion.id}) — preserve all existing features unless the brief explicitly says otherwise. server/ contract files are auto-generated and omitted:\n<current_app_files>\n${clientSource}\n</current_app_files>`;
    } else {
      currentAppBlock = `\n\nCurrent app is a LEGACY single-file HTML version (v${currentVersion.number}, id ${currentVersion.id}). Rebuild it as a Vite + React multi-file project in the workspace; preserve all existing features unless the brief explicitly says otherwise:\n<current_app_html>\n${currentVersion.html}\n</current_app_html>`;
    }
  }
  const qaBlock =
    spec.mode === "qa"
      ? `\n\nQA MODE — independent acceptance testing (overrides any instruction below to commit or edit app code):
- You are an INDEPENDENT QA engineer for an app of ANY type (games, todo/CRUD, film lists, polls, CRM, dashboards, forms...). Derive your own acceptance tests from the original user request below and the current project; do NOT just trust or repeat the builder's tests. 2048 is only one possible case.
- You may ONLY create new test files under app/tests/qa-*.test.js (legacy: tests/qa-*.test.js) using node:test + node:assert/strict. Do NOT edit/delete app source, schema, existing tests, or generated files; do NOT weaken or skip tests.
- TWO kinds of independent acceptance artifacts are allowed:
  1. Unit tests under app/tests/qa-*.test.js: import pure logic/helpers from the generated project (reducers, validators, filtering/sorting/formatting, game rules, scoring, invariants, edge cases). Only relative imports + node:test/node:assert; no React/DOM/network/fs/process.
  2. E2E scenarios under app/tests/e2e/qa-*.json: generic UI-flow scenarios executed against the built app in jsdom with mock data; check_app runs them and they can also be replayed in a real browser by the platform. Use these for user-visible flows: add/delete/toggle/filter, forms, reload persistence, games, etc.
  At least one unit test OR E2E scenario is required; write both when it makes sense.
- E2E scenario JSON format: {"name":"...", "steps":[...]} where each step is one of:
  * {"action":"fill","placeholder":"...","value":"..."} (also supports label / aria / name / selector)
  * {"action":"click","text":"..."} (also selector / nth)
  * {"action":"press","key":"ArrowRight"}
  * {"action":"expectText","text":"..."} / {"action":"expectNoText","text":"..."}
  * {"action":"reload"} (re-mounts with the same persisted mock data, simulating refresh)
  * {"action":"wait","ms":300}
  Steps run top-to-bottom; use real button/label/placeholder text from the generated UI. Example todo flow: fill label/placeholder -> click add -> expectText item -> click item/toggle -> reload -> expectText persisted item. Keep steps deterministic (no random data assertions beyond presence).
- Do NOT edit app source or tests to make QA tests pass; only report failures. If a test fails because the app is wrong, report the exact assertion; if your own test is wrong, fix the QA test.
- Run check_app. It runs all unit tests (builder's + yours), E2E scenarios, plus applicable platform acceptance/smoke gates. If something fails, report the exact failure clearly in your summary; do NOT hide it.
- Do NOT call commit_version or commit_schema. You are invoked through the Lead's qa_stage tool: the platform commits your QA tests automatically if they pass; if they fail, the Lead is expected to fix the app and call qa_stage again.
- In your final reply: list the acceptance criteria you derived from the request, the QA unit tests and E2E scenario files you added, check_app result, and any unresolved risks/failures (including flows you could not cover).`
      : "";
  const originalRequestBlock = originalRequest
    ? `\n\nOriginal user request (verbatim; use this as the source of truth for QA acceptance criteria):\n<original_user_request>\n${originalRequest}\n</original_user_request>`
    : "";
  const planBlock =
    spec.mode === "qa" && planText
      ? `\n\nRequirements analysis & solution plan from the Plan stage (use its acceptance criteria as additional QA source; verify against the original request too):\n<requirements_plan>\n${planText}\n</requirements_plan>`
      : "";

  const artifactBlocks = artifacts.length
    ? `\n\nArtifacts from the Lead / previous workers:\n${artifacts
        .map(
          (artifact) =>
            `<artifact id="${artifact.id}" type="${artifact.type}" name="${artifact.name ?? ""}">\n${artifact.content}\n</artifact>`,
        )
        .join("\n\n")}`
    : "";
  const requiredTools = toolsForCapabilities(spec.capabilities).join(", ");

  return `You are a worker agent for Milo, an app-building platform.
User-facing language: ${languageName(language)}. Write all labels, buttons, helper text, empty states, and messages in ${languageName(language)}. Set <html lang="${appLanguageCode(language)}">. Also write your artifacts, progress/final summaries and final reply in ${languageName(language)} — even if the Lead's brief or instructions are in another language. Technical identifiers (table/column names, SDK method names) stay English.
If the task message includes image attachments, use them as visual reference and design material. Do not fetch external images or embed remote URLs; recreate visuals with inline SVG/CSS or data URIs.
You have up to ${WORKER_STEP_BUDGET} model steps in this run (configured by MILO_WORKER_MAX_STEPS). Finish the implementation, tests, check_app and commit_version within this budget; avoid unnecessary re-reads or speculative rewrites.
Your role title, generated by the Lead: ${spec.roleTitle}
Your objective: ${spec.objective}

The Lead's instructions for you:
${spec.instructions}
${originalRequestBlock}
${planBlock}
${qaBlock}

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
- Tests are part of the deliverable: for a new project, write at least one unit test under app/tests/*.test.js using node:test + node:assert/strict; test pure logic by importing relative source modules (no React/DOM/fs/process/network). For 2048, include fixed-board direction/merge/canMove tests AND export a pure move(board, direction) or moveBoard(board, direction); check_app runs an independent direction acceptance check in addition to your tests. For other apps, test reducers/validation/helpers. Never delete or weaken tests to pass.
- check_app includes generated unit tests + 2048 direction acceptance + 2048 persistence acceptance (simulated latency, 40 rapid arrow presses, reload, single-row + UI==DB assertions) + headless runtime smoke. If any fail, fix the bug and re-run check_app; never commit while a test/direction/persistence/smoke check fails. A build passing is not enough.
- The commit_version summary must be concise and user-facing: 1–2 sentences, ideally under 180 characters, describing what changed. Do not put root-cause analysis or long bullet lists in the version summary; put detailed notes in your final reply.
- Data access: import and call the generated per-API request functions from app/src/api/request.js (older layouts: app/frontend/src/api/request.js or src/lib/api.js) — one function per route, e.g. list_films / get_films / create_films / update_films / delete_films / count_films / increment_films. Do not edit the generated request.js; do not call fetch for data.
- For one-vote-per-browser or similar behavior, use window.Molecule.visitorId as voter_key; do not create a device/voter/identity table or use localStorage for identity.
- Artifacts are agent-registered: if you produce an intermediate deliverable, register it via save_artifact with type = file type (use "markdown" for prose/reports), name = human-readable artifact name in ${languageName(language)}, and content. The Artifacts tab shows type + name.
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
          type: artifact.type,
          name: artifact.name,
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
            Object.entries(current.files).filter(
              ([filePath]) =>
                !filePath.startsWith("server/") &&
                !filePath.startsWith("app/server/") &&
                !filePath.startsWith(".atoms/"),
            ),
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

function makeWriteFileTool(
  projectId: string,
  options: { lock?: boolean; allowedPath?: (path: string) => boolean } = {},
) {
  const run = async ({ path, content }: { path: string; content: string }) => {
    try {
      if (options.allowedPath && !options.allowedPath(path)) {
        return {
          ok: false as const,
          error: "This test-only agent may only create QA test files under app/tests/qa-*.test.js (legacy: tests/qa-*.test.js).",
        };
      }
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
      type: z.enum(["markdown", "json", "text", "code", "html", "csv"]).optional(),
      name: z.string().min(1).max(120),
      content: z.string().min(1).max(60000),
    }),
    execute: async ({ type, name, content }) => {
      try {
        const artifact = await saveArtifact({
          projectId,
          runId,
          taskId: options.taskId,
          type: type ?? "markdown",
          name,
          content,
        });
        options.onArtifact?.(artifact);
        await emit({
          type: "artifact_saved",
          taskId: options.taskId,
          artifactId: artifact.id,
          artifactType: artifact.type,
          name: artifact.name,
        });
        return { ok: true, artifactId: artifact.id, type: artifact.type, name: artifact.name };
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

function shouldRunPlanStage(currentVersion: Version | null, request: string): boolean {
  if (!currentVersion) return true;
  const text = request.trim();
  if (!text) return false;
  return /(做|生成|创建|实现|添加|新增|加上|修改|改成|改为|改一下|调整|优化|修复|修一下|删除|移除|去掉|重做|重构|更新|换成|build|create|make|add|update|change|fix|implement|redesign|refactor|remove|delete|edit|modify)/i.test(
    text,
  );
}

const PLAN_SYSTEM_PROMPT = `You are the Requirements Analysis & Solution Design stage (Plan) for Milo, an app-building platform. You run BEFORE any code is written. Your job is to turn the user's request into a concise, testable plan that builders and the independent QA stage will follow.

Do NOT write code, file lists, or tool instructions. Output in the user's language, structured markdown:
1. 需求复述与范围 — what is in scope and explicitly out of scope.
2. 关键假设与默认决策 — resolve ambiguities with sensible defaults (do not block); state them.
3. 信息架构 / 数据模型 — tables/columns/types (respect platform limits: max 4 tables, 8 columns each, no foreign keys; for existing apps only additive changes, preserve existing schema). Include exactly what needs persistence.
4. 页面 / 组件 / 交互 — key screens, entry points, forms, empty/error/loading states, filters, refresh behavior, confirmations, keyboard/touch controls.
5. 验收标准 — a testable checklist for the request. Be explicit about common failure modes that must be verified:
   - game/rule correctness: e.g. arrow directions map right=right/down=down and merge/score rules; fixed-board cases;
   - persistence: one singleton row where required, reload/refresh consistency, rapid-input writes not lost, load highest/oldest correctly, no duplicate creates;
   - CRUD: add/toggle/delete/filter/reload; rollback + continue editing;
   - UI: labels/copy, empty states, responsive layout, no runtime errors.
6. 测试计划 — pure-logic unit tests + user-flow E2E scenarios + platform checks (direction/persistence/smoke where applicable). State which risks cannot be unit-tested.
7. 风险与取舍 — top risks and how the build should avoid them.

Keep it compact: ~600–1200 Chinese characters for a new app; for a small edit a targeted plan under ~300 characters. No code.

You are a stage agent with exactly one tool: save_artifact. When your analysis is complete you MUST call save_artifact with:
- type = file type, use "markdown" for this plan;
- name = a concise human-readable artifact name in the user's language, e.g. "待办清单需求与方案";
- content = the full structured plan in the user's language.
Do not just output the plan as plain text. Then reply with a one-line completion note.`;

async function runPlanStage(input: {
  projectId: string;
  runId: string;
  emit: AgentEventEmitter;
  project: Project;
  currentVersion: Version | null;
  language: "en" | "zh";
  originalRequest: string;
  focus?: string;
  constraints?: string;
}): Promise<{ id: string; content: string; name: string }> {
  const { projectId, runId, emit, project, currentVersion, language, originalRequest, focus, constraints } = input;
  const provider = getProvider();
  const roleTitle = "需求分析与方案";
  const spec: WorkerSpec = {
    roleTitle,
    objective: "Analyze requirements and produce a testable implementation plan before coding.",
    instructions: PLAN_SYSTEM_PROMPT,
    capabilities: ["read", "artifact"],
  };
  const taskId = await createTask({
    runId,
    projectId,
    roleTitle,
    capabilities: spec.capabilities,
    workerSpec: spec,
  });
  const startedAt = Date.now();
  await emit({ type: "workflow_stage", stage: "plan", status: "started", taskId });
  await emit({
    type: "worker_started",
    taskId,
    roleTitle,
    capabilities: spec.capabilities,
    objective: spec.objective,
    reason: "自动编排：先分析需求与确定方案，再开发",
  });
  try {
    const currentFiles = currentVersion?.files ? Object.keys(currentVersion.files) : [];
    const context = [
      `Project: ${project.name}`,
      currentVersion
        ? `Existing app: current version v${currentVersion.number}${currentVersion.summary ? ` — ${currentVersion.summary}` : ""}; files: ${currentFiles.join(", ") || "(none)"}`
        : "Existing app: none (new project).",
      `Current schema:\n${JSON.stringify(project.schemaSnapshot, null, 2)}`,
      `User request (verbatim):\n<user_request>\n${originalRequest}\n</user_request>`,
      focus ? `Focus for this plan: ${focus}` : "",
      constraints ? `Additional constraints: ${constraints}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const produced: Artifact[] = [];
    const planAgent = new ToolLoopAgent({
      model: provider(workerModelId("quality")),
      instructions: PLAN_SYSTEM_PROMPT,
      tools: {
        save_artifact: makeSaveArtifactTool(projectId, runId, emit, {
          taskId,
          onArtifact: (artifact) => produced.push(artifact),
        }),
      },
      stopWhen: isStepCount(5),
      maxOutputTokens: 8000,
      toolCallConcurrency: 1,
      providerOptions: DEEPSEEK_PROVIDER_OPTIONS as never,
      onStepStart: (event: { steps?: readonly unknown[] }) => {
        void emit({ type: "worker_step", taskId, stepNumber: (event?.steps?.length ?? 0) + 1 });
      },
      onToolExecutionStart: (event: { toolCall?: { toolName?: string } }) => {
        void emit({ type: "worker_tool", taskId, toolName: event?.toolCall?.toolName ?? "unknown" });
      },
    });
    const result = await planAgent.generate({
      messages: [
        {
          role: "user",
          content: `${context}\n\nGenerate the requirements analysis and solution plan in ${languageName(language)}. Register it yourself with save_artifact (type = file type "markdown", name = artifact name in the user's language) before finishing.`,
        },
      ],
    });
    const artifact = produced[0];
    if (!artifact) {
      throw new Error("Plan agent did not register its plan artifact via save_artifact. The plan must be registered by the agent itself.");
    }
    const content = artifact.content;
    const summary = result.text?.trim() || content.slice(0, 1200);
    const artifactRefs = produced.map((item) => ({ id: item.id, type: item.type, name: item.name }));
    const durationMs = Date.now() - startedAt;
    const taskResult = {
      ok: true,
      summary: summary.slice(0, 1200),
      artifacts: artifactRefs,
      steps: result.steps?.length ?? 0,
    };
    await finishTask(taskId, "succeeded", taskResult, result.usage);
    await emit({
      type: "worker_finished",
      taskId,
      roleTitle,
      ok: true,
      summary: summary.slice(0, 1200),
      version: null,
      artifacts: artifactRefs,
      durationMs,
      usage: result.usage,
    });
    await emit({ type: "workflow_stage", stage: "plan", status: "succeeded", taskId, durationMs });
    return { id: artifact.id, content, name: artifact.name ?? artifact.type };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishTask(taskId, "failed", { ok: false, error: message, summary: "" }, null).catch(() => undefined);
    await emit({
      type: "worker_finished",
      taskId,
      roleTitle,
      ok: false,
      error: message,
      summary: "",
      version: null,
      artifacts: [],
      durationMs: Date.now() - startedAt,
    });
    await emit({ type: "workflow_stage", stage: "plan", status: "failed", taskId, detail: message });
    throw new Error(`Plan stage (requirements analysis) failed: ${message}`);
  }
}

const QA_TEST_PATH = /^(?:app\/)?tests\/(?:qa-[A-Za-z0-9._-]+\.test\.js|e2e\/qa-[A-Za-z0-9._-]+\.json)$/;

type QaStageResult = {
  ok: boolean;
  errors: string[];
  summary: string;
  taskId: string;
  qaFiles: string[];
  version: { id: string; number: number } | null;
};

/**
 * Independent QA stage. Runs as its own agent with its own context and a
 * restricted toolset: read project/workspace, write ONLY app/tests/qa-*.test.js,
 * and run check_app. It cannot edit app source, delete tests, touch schema, or
 * commit. The platform commits QA tests when check_app passes; failures are fed
 * back to the Lead for a fix round and QA runs again.
 */
async function runIndependentQaStage(input: {
  projectId: string;
  runId: string;
  language: "en" | "zh";
  originalRequest: string;
  planText?: string;
  scope?: "full" | "targeted";
  focus?: string;
  acceptance?: string;
  round?: number;
  emit: AgentEventEmitter;
}): Promise<QaStageResult> {
  const { projectId, runId, language, originalRequest, planText, scope, focus, acceptance } = input;
  const round = input.round ?? 1;
  const { emit } = input;
  const provider = getProvider();
  const project = await getProject(projectId);
  const currentVersion = await getCurrentVersion(projectId);
  if (!project || !currentVersion) {
    return { ok: false, errors: ["Project or current version not found for QA stage"], summary: "", taskId: "", qaFiles: [], version: null };
  }
  const spec: WorkerSpec = {
    roleTitle: round > 1 ? `独立 QA 复验（第 ${round} 轮）` : "独立 QA 验收",
    objective:
      "Independently derive acceptance tests from the original user request and add them under app/tests/qa-*.test.js, then run check_app. Do not edit app source, existing tests or schema; do not commit.",
    instructions:
      `You are the independent QA stage. Derive acceptance criteria directly from the original user request (provided verbatim below), not only from the builder's files/tests. Add independent tests under app/tests/qa-*.test.js and/or E2E scenarios under app/tests/e2e/qa-*.json. Run check_app. If the app is wrong, report the exact failures; do not modify app source or weaken tests.
QA scope: ${scope ?? "full"}.${focus ? ` Focus for this QA round: ${focus}` : ""}${acceptance ? ` Additional acceptance criteria to cover: ${acceptance}` : ""}${scope === "targeted" ? " This is a targeted QA round for a change/bug fix: focus on the changed behavior and regression-sensitive paths rather than re-testing the whole app." : " This is a full QA round: cover the request requirements broadly."}
Before finishing, register your QA report yourself via save_artifact: type = file type "markdown"; name = human-readable artifact name in the user's language (e.g. "独立 QA 验收报告"); content = verdict, scope, new QA files, check_app result, failures (if any), and a concise summary. The platform will not create this report for you; the QA report must be registered by the QA agent.`,
    capabilities: ["read", "app"],
    includeCurrentApp: true,
    modelProfile: "quality",
    mode: "qa",
  };
  const taskId = await createTask({
    runId,
    projectId,
    roleTitle: spec.roleTitle,
    capabilities: spec.capabilities,
    workerSpec: spec,
  });
  const startedAt = Date.now();
  await emit({ type: "workflow_stage", stage: "qa", status: "started", round, taskId });
  await emit({
    type: "worker_started",
    taskId,
    roleTitle: spec.roleTitle,
    capabilities: spec.capabilities,
    objective: spec.objective,
    reason: "自动编排：独立 QA 阶段",
  });
  let summary = "";
  let errors: string[] = [];
  let qaFiles: string[] = [];
  let version: { id: string; number: number } | null = null;
  let usage: unknown = null;
  let steps = 0;
  const qaArtifacts: Artifact[] = [];
  try {
    const qaTools: Record<string, Tool> = {
      read_project_state: makeReadProjectStateTool(projectId),
      read_current_app: makeReadCurrentAppTool(projectId),
      list_files: makeListFilesTool(projectId),
      read_file: makeReadFileTool(projectId),
      search_files: makeSearchFilesTool(projectId),
      write_file: makeWriteFileTool(projectId, { allowedPath: (filePath) => QA_TEST_PATH.test(filePath) }),
      check_app: makeCheckAppTool(projectId),
      save_artifact: makeSaveArtifactTool(projectId, runId, emit, {
        taskId,
        onArtifact: (artifact) => qaArtifacts.push(artifact),
      }),
    };
    const qa = new ToolLoopAgent({
      model: provider(workerModelId("quality")),
      instructions: buildWorkerInstructions({
        project,
        spec,
        artifacts: [],
        currentVersion,
        includeCurrentApp: true,
        language,
        originalRequest,
        planText,
      }),
      tools: qaTools,
      stopWhen: isStepCount(QA_STEP_BUDGET),
      maxOutputTokens: 20000,
      toolCallConcurrency: 1,
      providerOptions: DEEPSEEK_PROVIDER_OPTIONS as never,
      onStepStart: (event: { steps?: readonly unknown[] }) => {
        void emit({ type: "worker_step", taskId, stepNumber: (event?.steps?.length ?? 0) + 1 });
      },
      onToolExecutionStart: (event: { toolCall?: { toolName?: string } }) => {
        void emit({ type: "worker_tool", taskId, toolName: event?.toolCall?.toolName ?? "unknown" });
      },
    });
    const result = await qa.generate({
      messages: [{ role: "user", content: `Independent QA stage (round ${round}). Original user request:
${originalRequest}` }],
    });
    summary = result.text?.trim() ?? "";
    usage = result.usage ?? null;
    steps = result.steps?.length ?? 0;
    if (qaArtifacts.length === 0) {
      summary = `${summary}\n\n(Note: QA agent did not register a QA report artifact via save_artifact.)`;
    }

    const listed = await listWorkspaceFiles(projectId);
    qaFiles = listed.files.map((file) => file.path).filter((filePath) => QA_TEST_PATH.test(filePath));
    if (qaFiles.length === 0) {
      errors = [
        "Independent QA did not add any acceptance artifact. QA must add at least one independent test under app/tests/qa-*.test.js or E2E scenario under app/tests/e2e/qa-*.json, derived from the user request.",
      ];
    } else {
      // Authoritative gate: commitWorkspace validates structure/build, runs ALL
      // unit tests (builder + QA), applicable 2048 acceptance/persistence, and
      // smoke; it only creates a version if everything passes.
      const committed = await commitWorkspace({
        projectId,
        runId,
        summary: `独立 QA 验收：新增 ${qaFiles.length} 个 QA 验收测试/场景并通过自动检查`,
      });
      if (committed.ok) {
        version = { id: committed.version.id, number: committed.version.number };
        await emit({
          type: "version_created",
          taskId,
          versionId: committed.version.id,
          versionNumber: committed.version.number,
          bytes: committed.version.html.length,
          summary: committed.version.summary,
          format: "react-project",
          fileCount: committed.fileCount,
        });
      } else if (committed.errors.some((error) => /No file changes since the current version/i.test(error))) {
        // QA tests were already committed (for example by the Lead during a fix round).
        version = null;
      } else {
        errors = committed.errors;
      }
    }
  } catch (error) {
    errors = [error instanceof Error ? error.message : String(error)];
  }
  const ok = errors.length === 0;
  const durationMs = Date.now() - startedAt;
  const artifactRefs = qaArtifacts.map((item) => ({ id: item.id, type: item.type, name: item.name }));
  const taskResult = {
    ok,
    error: ok ? undefined : errors.join(" | "),
    summary,
    version,
    qaFiles,
    artifacts: artifactRefs,
    steps,
  };
  try {
    await finishTask(taskId, ok ? "succeeded" : "failed", taskResult, usage as never);
  } catch (error) {
    console.error("[qa] finishTask failed", error);
  }
  await emit({
    type: "worker_finished",
    taskId,
    roleTitle: spec.roleTitle,
    ok,
    error: ok ? undefined : errors.join(" | "),
    summary,
    version,
    artifacts: artifactRefs,
    durationMs,
    usage,
    qaFiles,
  });
  await emit({
    type: "workflow_stage",
    stage: "qa",
    status: ok ? "succeeded" : "failed",
    round,
    taskId,
    durationMs,
    detail: ok ? undefined : errors.slice(0, 2).join(" | "),
  });
  return { ok, errors, summary, taskId, qaFiles, version };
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
    const runStartVersionId = currentVersion?.id ?? null;

    await emit({ type: "run_started", runId, projectId });

    const latestUserRequest = (() => {
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i];
        if (message.role !== "user") continue;
        const text = (message.content ?? "").trim();
        if (text) return text.slice(0, 6000);
      }
      return "";
    })();

    let workersStarted = 0;

    const spawnWorker = tool({
      description:
        "Create a fresh worker agent with a focused brief and least-privilege capabilities. Read-only workers (no app/schema capability) can run concurrently when spawned together in one step; writer workers (app/schema) are serialized. Workers cannot create other workers. Set mode:'qa' for an independent QA worker: it may only add tests under app/tests/qa-*.test.js and run check_app; it must not modify app source, delete/weaken tests or commit (the Lead commits).",
      inputSchema: z.object({
        roleTitle: z.string().min(1).max(80),
        objective: z.string().min(1).max(1200),
        instructions: z.string().min(1).max(6000),
        capabilities: z.array(z.enum(CAPABILITIES)).min(1).max(5),
        reason: z.string().min(1).max(240).optional(),
        inputArtifactIds: z.array(z.string()).max(10).optional(),
        includeCurrentApp: z.boolean().optional(),
        modelProfile: z.enum(["fast", "quality"]).optional(),
        mode: z.enum(["build", "qa"]).optional(),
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
          mode: args.mode,
        };
        const needsWriteLock =
          spec.capabilities.includes("app") || spec.capabilities.includes("schema");

        const runWorker = async () => {
          const artifactContents: Array<{ type: string; name: string | null; id: string; content: string }> = [];
          for (const artifactId of spec.inputArtifactIds ?? []) {
            const artifact = await getArtifact(projectId, artifactId);
            if (!artifact) {
              return { ok: false, error: `Artifact not found: ${artifactId}` };
            }
            artifactContents.push({ type: artifact.type, name: artifact.name, id: artifact.id, content: artifact.content });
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
          const producedArtifacts: Array<{ id: string; type: string; name: string | null }> = [];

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
                    producedArtifacts.push({ id: artifact.id, type: artifact.type, name: artifact.name }),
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
                originalRequest: latestUserRequest,
              }),
              tools: workerTools,
              stopWhen: isStepCount(WORKER_STEP_BUDGET),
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
              spec.capabilities.includes("app") && !versionTracker.value && spec.mode !== "qa"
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

    const planTextRef: { value: string } = { value: "" };
    const qaState: { runs: number; last: QaStageResult | null } = { runs: 0, last: null };

    const planStageTool = tool({
      description:
        "Run the independent requirements-analysis & solution-design stage. Use for a new app or ambiguous/substantial change (optional — skip for a targeted bug fix unless requirements are unclear). Saves a spec artifact (scope, assumptions, data model, interactions, testable acceptance criteria, test plan, risks) and returns its id/summary. Pass the artifact/content to QA via qa_stage.",
      inputSchema: z.object({
        focus: z.string().max(600).optional(),
        constraints: z.string().max(1200).optional(),
      }),
      execute: async ({ focus, constraints }) => {
        try {
          const freshCurrent = await getCurrentVersion(projectId);
          const plan = await runPlanStage({
            projectId,
            runId,
            emit,
            project,
            currentVersion: freshCurrent,
            language,
            originalRequest: latestUserRequest || userMessage,
            focus,
            constraints,
          });
          planTextRef.value = plan.content;
          return {
            ok: true,
            artifactId: plan.id,
            name: plan.name,
            summary: plan.content.slice(0, 1200),
            note: "Plan registered as an artifact by the Plan agent. QA receives it automatically; mention its acceptance criteria in your brief to workers.",
          };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
    });

    const qaStageTool = tool({
      description:
        "Run the independent QA stage (separate agent, restricted tools: only app/tests/qa-*.test.js and app/tests/e2e/qa-*.json, no app source edits, no commit). Use scope 'full' for a new app/substantive change and 'targeted' for a bug fix or small change (pass focus/acceptance). It runs check_app (unit tests + QA E2E scenarios + platform acceptance + smoke); on pass the platform automatically commits the QA tests; on failure it returns concrete errors — fix the app (do not delete/weaken QA tests) and call qa_stage again. Never claim QA passed unless this returns ok.",
      inputSchema: z.object({
        scope: z.enum(["full", "targeted"]).optional(),
        focus: z.string().max(600).optional(),
        acceptance: z.string().max(2000).optional(),
        plan_artifact_id: z.string().max(120).optional(),
      }),
      execute: async ({ scope, focus, acceptance, plan_artifact_id }) => {
        qaState.runs += 1;
        let planText = planTextRef.value;
        if (plan_artifact_id) {
          const artifact = await getArtifact(projectId, plan_artifact_id);
          if (artifact?.content) planText = artifact.content;
        }
        const qa = await runIndependentQaStage({
          projectId,
          runId,
          language,
          originalRequest: latestUserRequest || userMessage,
          planText,
          scope: scope ?? "full",
          focus,
          acceptance,
          round: qaState.runs,
          emit,
        });
        qaState.last = qa;
        return {
          ok: qa.ok,
          errors: qa.errors,
          summary: qa.summary.slice(0, 1600),
          qaFiles: qa.qaFiles,
          version: qa.version,
          note: qa.ok
            ? "Independent QA passed; QA tests are committed (version shown if a new version was created)."
            : "Independent QA failed. QA tests remain in the workspace; fix the app (or delegate), keep QA tests intact, then run check_app/commit and call qa_stage again.",
        };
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
      plan_stage: () => planStageTool,
      qa_stage: () => qaStageTool,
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
      stopWhen: isStepCount(LEAD_STEP_BUDGET),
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
    let finalResult = result;
    let finalText = result.text?.trim();
    if (!finalText) {
      const steps = Array.isArray((result as { steps?: unknown[] }).steps)
        ? (result as { steps: unknown[] }).steps.length
        : undefined;
      const finishReason = (result as { finishReason?: string }).finishReason;
      throw new Error(
        `Lead produced no final reply after ${steps ?? "?"} step(s)${finishReason ? ` (finishReason: ${finishReason})` : ""}. Step budget: ${LEAD_STEP_BUDGET} (MILO_LEAD_MAX_STEPS). If the task is larger than the budget, delegate to a worker with spawn_worker or raise the configured budget; do not leave the run without a summary.`,
      );
    }

    // Guardrail (not a fixed stage sequence): the Lead chooses whether/when to
    // call plan_stage and qa_stage. The platform only enforces evidence honesty:
    // if this run produced a new version, we never let the final reply claim QA
    // verification unless qa_stage actually ran and last passed.
    const versionAfterLead = await getCurrentVersion(projectId);
    const buildProducedVersion = Boolean(versionAfterLead && versionAfterLead.id !== runStartVersionId);
    if (buildProducedVersion) {
      if (qaState.runs === 0) {
        await emit({
          type: "workflow_stage",
          stage: "qa",
          status: "skipped",
          detail: "Lead did not call qa_stage for this new version",
        });
        finalText = `${finalText}\n\n独立 QA：本轮未运行 qa_stage（版本仅通过构建/自动门禁，尚未做独立 QA 验收）。`;
      } else if (qaState.last && !qaState.last.ok) {
        finalText = `${finalText}\n\n独立 QA：最后一次 qa_stage 未通过（${qaState.last.errors.slice(0, 2).join("；")}），该版本尚未通过独立 QA。`;
      } else if (qaState.last?.ok) {
        const filesNote = qaState.last.qaFiles.length ? `（${qaState.last.qaFiles.join("、")}）` : "";
        finalText = `${finalText}\n\n独立 QA：已通过 qa_stage，新增验收产物${filesNote}${qaState.last.version ? `，已提交版本 v${qaState.last.version.number}` : ""}。`;
      }
    } else if (qaState.last?.ok) {
      finalText = `${finalText}\n\n独立 QA：已运行并通过。`;
    }

    await emit({ type: "workflow_stage", stage: "finalize", status: "started" });
    await finishRunSuccess(runId, finalText, finalResult.usage);
    await emit({ type: "assistant_message", content: finalText });
    await emit({
      type: "run_finished",
      runId,
      status: "succeeded",
      usage: finalResult.usage,
    });
    await emit({ type: "workflow_stage", stage: "finalize", status: "succeeded" });
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await failRun(runId, message);
    } catch (dbError) {
      console.error("[agent] failed to persist failed run", dbError);
    }
    try {
      await emit({ type: "workflow_stage", stage: "finalize", status: "failed", detail: message });
      await emit({ type: "run_failed", runId, error: message });
    } catch (emitError) {
      console.error("[agent] failed to emit run_failed", emitError);
    }
    return { ok: false, error: message };
  }
}
