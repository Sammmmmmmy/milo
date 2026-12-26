import { ToolLoopAgent, tool, isStepCount } from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';

// Load local env without printing values. Prefer .env.local, fall back to .env.
const envFile = existsSync('.env.local') ? '.env.local' : existsSync('.env') ? '.env' : null;
if (envFile) {
  process.loadEnvFile(envFile);
}

const dryRun = process.argv.includes('--dry-run');
const leadModelId = process.env.SPIKE_LEAD_MODEL || 'deepseek-v4-pro';
const workerModelId = process.env.SPIKE_WORKER_MODEL || 'deepseek-v4-flash';

if (!dryRun && !process.env.DEEPSEEK_API_KEY) {
  console.error(
    'Missing DEEPSEEK_API_KEY. Copy .env.example to .env.local and fill in the key, then run: pnpm spike',
  );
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

const artifacts = new Map();

const spawnWorker = tool({
  description:
    'Create a fresh worker agent for one focused task. The worker has its own context and receives only your brief. Use this when a task should be delegated instead of done yourself.',
  inputSchema: z.object({
    roleTitle: z.string().min(1).max(80).describe('Short role title for this worker'),
    objective: z.string().min(1).max(1200).describe('What this worker must accomplish'),
    instructions: z
      .string()
      .min(1)
      .max(4000)
      .describe('Detailed brief: scope, constraints, expected deliverable, and what must not change'),
  }),
  execute: async ({ roleTitle, objective, instructions }) => {
    const createdHere = [];
    const saveArtifact = tool({
      description:
        'Save a deliverable artifact for the Lead. Use this for the complete design/specification.',
      inputSchema: z.object({
        kind: z.enum(['requirements', 'architecture', 'data_model', 'design', 'note']),
        content: z.string().min(1),
      }),
      execute: async ({ kind, content }) => {
        const artifactId = `art_${randomUUID()}`;
        artifacts.set(artifactId, { artifactId, kind, content });
        createdHere.push(artifactId);
        return { artifactId, kind };
      },
    });

    const startedAt = Date.now();
    const worker = new ToolLoopAgent({
      model: deepseek(workerModelId),
      instructions: `You are a worker agent for an app-building platform.

Your role title: ${roleTitle}

The Lead's brief:
${instructions}

Rules:
- Complete the objective using only the tools you are given.
- Save the complete deliverable with save_artifact before finishing.
- Do not create other agents.
- Finish with a concise summary of what you delivered.`,
      tools: { save_artifact: saveArtifact },
      stopWhen: isStepCount(4),
    });

    try {
      const result = await worker.generate({
        prompt: objective,
        providerOptions,
      });

      return {
        roleTitle,
        workerSummary: result.text,
        artifacts: createdHere.map((id) => artifacts.get(id)),
        steps: result.steps?.length ?? 0,
        stoppedBy: result.stoppedBy,
        durationMs: Date.now() - startedAt,
        usage: result.usage,
      };
    } catch (error) {
      return {
        roleTitle,
        error: error instanceof Error ? error.message : String(error),
        artifacts: createdHere.map((id) => artifacts.get(id)),
        durationMs: Date.now() - startedAt,
      };
    }
  },
});

const lead = new ToolLoopAgent({
  model: deepseek(leadModelId),
  instructions: `You are the Lead Agent for an app-building platform.

You do not write the deliverable yourself. You delegate to workers by calling spawn_worker.
A worker starts with a fresh context and only knows what you put in the brief.

For this spike:
- You MUST call spawn_worker exactly once to have a worker design the data model and first-screen structure for a team polling app.
- Write a clear roleTitle, objective, and instructions for the worker.
- The app lets users create polls, add options, vote, and view results. Data must persist.
- After the worker returns, reply with a concise summary and the artifact ID(s).

Do not call spawn_worker more than once. Do not attempt to write the design yourself.`,
  tools: { spawn_worker: spawnWorker },
  stopWhen: isStepCount(6),
});

console.log(
  JSON.stringify(
    {
      spike: 'lead -> dynamic worker',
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
      'For the spike, design the data model and first-screen structure for a team polling app where users can create polls, add options, vote, and view results. Delegate this design to a worker.',
    providerOptions,
  });

  const toolCalls = result.steps.flatMap((step) => step.toolCalls ?? []);
  const spawned = toolCalls.some((call) => call.toolName === 'spawn_worker');

  console.log('\n=== LEAD RESULT ===');
  console.log(
    JSON.stringify(
      {
        text: result.text,
        steps: result.steps?.length ?? 0,
        toolCalls: toolCalls.map((call) => call.toolName),
        spawnedWorker: spawned,
        stoppedBy: result.stoppedBy,
        usage: result.usage,
        durationMs: Date.now() - startedAt,
      },
      null,
      2,
    ),
  );

  console.log('\n=== ARTIFACTS ===');
  console.log(JSON.stringify([...artifacts.values()], null, 2));

  if (!spawned) {
    console.error('\nSPIKE WARNING: Lead did not call spawn_worker.');
    process.exitCode = 2;
  }
} catch (error) {
  console.error('\nSPIKE FAILED');
  console.error(error);
  process.exit(1);
}
