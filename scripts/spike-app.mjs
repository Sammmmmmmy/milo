import { ToolLoopAgent, tool, isStepCount } from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

// Load local env without printing values. Prefer .env.local, fall back to .env.
const envFile = existsSync('.env.local') ? '.env.local' : existsSync('.env') ? '.env' : null;
if (envFile) process.loadEnvFile(envFile);

const dryRun = process.argv.includes('--dry-run');
const leadModelId = process.env.SPIKE_APP_LEAD_MODEL || process.env.SPIKE_LEAD_MODEL || 'deepseek-v4-pro';
const workerModelId =
  process.env.SPIKE_APP_WORKER_MODEL || process.env.SPIKE_WORKER_MODEL || 'deepseek-v4-pro';

if (!dryRun && !process.env.DEEPSEEK_API_KEY) {
  console.error('Missing DEEPSEEK_API_KEY in .env.local or .env');
  process.exit(1);
}

if (dryRun) {
  console.log(
    JSON.stringify(
      {
        mode: 'dry-run',
        leadModel: leadModelId,
        workerModel: workerModelId,
        hasDeepSeekKey: Boolean(process.env.DEEPSEEK_API_KEY),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const deepseek = createDeepSeek({
  apiKey: process.env.DEEPSEEK_API_KEY,
  ...(process.env.DEEPSEEK_BASE_URL ? { baseURL: process.env.DEEPSEEK_BASE_URL } : {}),
});

const providerOptions = {
  deepseek: {
    thinking: { type: 'disabled' },
  },
};

const state = {
  schema: { tables: [] },
  versions: [],
  currentVersion: null,
};

const workerMetrics = [];
let workersStarted = 0;

function validateSchema(tables) {
  const errors = [];
  const reservedTables = new Set(['users', 'user', 'teams', 'team', 'accounts', 'sessions']);
  const reservedColumns = new Set(['id', 'created_at']);
  const tableNames = new Set();
  for (const table of tables) {
    if (reservedTables.has(table.name)) errors.push(`Table "${table.name}" is not allowed (no auth/team/user data).`);
    if (tableNames.has(table.name)) errors.push(`Duplicate table "${table.name}".`);
    tableNames.add(table.name);
    const columnNames = new Set();
    for (const column of table.columns) {
      if (reservedColumns.has(column.name)) {
        errors.push(`Column "${table.name}.${column.name}" is auto-managed; remove it from the schema.`);
      }
      if (columnNames.has(column.name)) errors.push(`Duplicate column "${table.name}.${column.name}".`);
      columnNames.add(column.name);
    }
  }
  return errors;
}

function validateAppHtml(html) {
  const errors = [];
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) errors.push('HTML must be a complete document.');
  if (html.length < 1000) errors.push('HTML looks too short; build the full app.');
  if (!/<script[\s>]/i.test(html)) errors.push('The app needs an inline <script> for interactivity.');
  if (/localStorage|sessionStorage|indexedDB/i.test(html)) {
    errors.push('Do not use browser storage; use window.Molecule.db instead.');
  }
  if (!/Molecule\s*\.\s*db/.test(html)) {
    errors.push('Use the platform persistence API: window.Molecule.db.');
  }
  if (
    /<script[^>]+src\s*=\s*["']https?:\/\//i.test(html) ||
    /<link[^>]+href\s*=\s*["']https?:\/\//i.test(html) ||
    /<(?:img|iframe|video|audio)[^>]+src\s*=\s*["']https?:\/\//i.test(html) ||
    /@import\s+url\(\s*["']?https?:/i.test(html)
  ) {
    errors.push('External resources are not allowed; keep the app self-contained.');
  }
  if (!state.schema.tables.length) errors.push('Call commit_schema before write_app.');
  return errors;
}

const getProjectState = tool({
  description: 'Read the current project schema, version count, and current version summary.',
  inputSchema: z.object({}),
  execute: async () => ({
    schema: state.schema,
    versionCount: state.versions.length,
    currentVersion: state.currentVersion
      ? { id: state.currentVersion.id, bytes: state.currentVersion.bytes, createdAt: state.currentVersion.createdAt }
      : null,
  }),
});

const commitSchema = tool({
  description:
    'Validate and store the app data model. The platform automatically adds id and created_at to each table. Only simple tables are supported: no auth/users/teams, no foreign keys.',
  inputSchema: z.object({
    tables: z
      .array(
        z.object({
          name: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
          columns: z
            .array(
              z.object({
                name: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
                type: z.enum(['text', 'integer', 'number', 'boolean', 'timestamp']),
              }),
            )
            .min(1)
            .max(8),
        }),
      )
      .min(1)
      .max(3),
  }),
  execute: async ({ tables }) => {
    const errors = validateSchema(tables);
    if (errors.length) return { ok: false, errors };
    state.schema = { tables };
    return {
      ok: true,
      schema: state.schema,
      autoColumns: ['id', 'created_at'],
    };
  },
});

const writeApp = tool({
  description:
    'Submit a complete single-file HTML app. The platform validates it and creates a version. If it returns errors, fix them and call write_app again.',
  inputSchema: z.object({
    html: z.string().min(500).max(200000),
  }),
  execute: async ({ html }) => {
    const errors = validateAppHtml(html);
    if (errors.length) return { ok: false, errors };
    const version = {
      id: `ver_${randomUUID()}`,
      createdAt: new Date().toISOString(),
      bytes: Buffer.byteLength(html, 'utf8'),
      html,
      schema: state.schema,
    };
    state.versions.push(version);
    state.currentVersion = version;
    writeFileSync('/tmp/atoms-spike-app.html', html, 'utf8');
    return {
      ok: true,
      versionId: version.id,
      bytes: version.bytes,
      tables: state.schema.tables.map((t) => t.name),
    };
  },
});

const workerInstructions = `You are a worker agent. Build the requested single-file web app.

Hard platform constraints:
- One self-contained HTML document with inline CSS and inline JavaScript. No external scripts, stylesheets, fonts, images, videos, or iframes. No external URLs for assets.
- No login, auth, users, teams, or accounts. All visitors share the same data.
- Persist app data ONLY through the injected runtime: window.Molecule.db.
  API (use exactly these names):
    await window.Molecule.db.list(table, { where?, order?, limit? })
    await window.Molecule.db.get(table, id)
    await window.Molecule.db.insert(table, row)
    await window.Molecule.db.update(table, id, patch)
    await window.Molecule.db.delete(table, id)
    await window.Molecule.db.count(table, { where? })
  Tables/columns are exactly those you commit with commit_schema. id and created_at are added automatically.
- Do not use localStorage, sessionStorage, indexedDB, cookies, external fetch, or a backend you invent.
- Data model constraints: no users/teams/auth tables; no foreign keys; at most 3 tables, 8 columns each; allowed types: text, integer, number, boolean, timestamp. Do not declare id or created_at.
- Call commit_schema exactly once before write_app.
- Build a complete, interactive, responsive single-page app. Do not leave placeholders or TODOs.
- Call write_app with the complete HTML. If it returns errors, fix them and retry.
- Do not create any other agents.

Your role/instructions from the Lead:
`;

const spawnWorker = tool({
  description:
    'Create a fresh worker agent for a focused task. The worker starts with a fresh context and can use only the capabilities you grant. Use this instead of doing the work yourself.',
  inputSchema: z.object({
    roleTitle: z.string().min(1).max(80),
    objective: z.string().min(1).max(1200),
    instructions: z.string().min(1).max(6000),
    capabilities: z.array(z.enum(['read', 'schema', 'app'])).min(1).max(3),
  }),
  execute: async ({ roleTitle, objective, instructions, capabilities }) => {
    if (workersStarted >= 2) return { ok: false, error: 'Worker limit reached for this spike.' };
    workersStarted++;
    const startedAt = Date.now();
    const workerTools = { get_project_state: getProjectState };
    if (capabilities.includes('schema')) workerTools.commit_schema = commitSchema;
    if (capabilities.includes('app')) workerTools.write_app = writeApp;

    const worker = new ToolLoopAgent({
      model: deepseek(workerModelId),
      instructions: `${workerInstructions}${instructions}`,
      tools: workerTools,
      stopWhen: isStepCount(10),
      maxOutputTokens: 16000,
    });

    try {
      const result = await worker.generate({
        prompt: objective,
        providerOptions,
      });
      const toolCalls = result.steps.flatMap((step) => step.toolCalls ?? []).map((call) => call.toolName);
      const version = state.currentVersion
        ? { id: state.currentVersion.id, bytes: state.currentVersion.bytes }
        : null;
      const metrics = {
        roleTitle,
        capabilities,
        steps: result.steps?.length ?? 0,
        toolCalls,
        version,
        durationMs: Date.now() - startedAt,
        usage: result.usage,
        stoppedBy: result.stoppedBy,
      };
      workerMetrics.push(metrics);
      return {
        ok: Boolean(version),
        ...metrics,
        workerSummary: result.text,
        schema: state.schema,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        roleTitle,
        capabilities,
        durationMs: Date.now() - startedAt,
      };
    }
  },
});

const lead = new ToolLoopAgent({
  model: deepseek(leadModelId),
  instructions: `You are the Lead Agent for an app-building platform.

You do not write code or schemas yourself. You delegate to workers with spawn_worker.

For this spike:
- Create EXACTLY ONE worker with capabilities ["read", "schema", "app"].
- The worker's brief must cover: build a team polling app where a user can create a poll with a question and 2-4 options, vote, and see results; persisted data; team poll; shared data; no login.
- Include the platform constraints in the brief so the worker commits a simple schema (no users/teams, no foreign keys) and builds a self-contained interactive app using window.Molecule.db.
- After the worker returns, reply with a concise summary and the version ID. Do not write the HTML yourself.
Do not create more than one worker.`,
  tools: { spawn_worker: spawnWorker },
  stopWhen: isStepCount(4),
  maxOutputTokens: 4000,
});

console.log(
  JSON.stringify(
    {
      spike: 'Lead -> dynamic worker -> schema + app version',
      leadModel: leadModelId,
      workerModel: workerModelId,
    },
    null,
    2,
  ),
);

const startedAt = Date.now();
try {
  const result = await lead.generate({
    prompt:
      'Build a team polling app. Users can create a poll with a question and 2-4 options, vote, and see results. The data must persist. Delegate the build to one worker.',
    providerOptions,
  });

  const leadToolCalls = result.steps.flatMap((step) => step.toolCalls ?? []).map((call) => call.toolName);
  console.log('\n=== LEAD RESULT ===');
  console.log(
    JSON.stringify(
      {
        text: result.text,
        steps: result.steps?.length ?? 0,
        toolCalls: leadToolCalls,
        stoppedBy: result.stoppedBy,
        usage: result.usage,
        durationMs: Date.now() - startedAt,
      },
      null,
      2,
    ),
  );
  console.log('\n=== WORKER METRICS ===');
  console.log(JSON.stringify(workerMetrics, null, 2));
  console.log('\n=== SCHEMA ===');
  console.log(JSON.stringify(state.schema, null, 2));
  console.log('\n=== VERSION ===');
  console.log(
    JSON.stringify(
      {
        versionCount: state.versions.length,
        currentVersion: state.currentVersion
          ? { id: state.currentVersion.id, bytes: state.currentVersion.bytes, createdAt: state.currentVersion.createdAt }
          : null,
        outputFile: '/tmp/atoms-spike-app.html',
      },
      null,
      2,
    ),
  );

  if (!leadToolCalls.includes('spawn_worker') || !state.currentVersion) {
    console.error('\nSPIKE WARNING: no worker or no app version was produced.');
    process.exitCode = 2;
  }
} catch (error) {
  console.error('\nSPIKE FAILED');
  console.error(error);
  process.exit(1);
}
