import { Pool, type PoolClient, type QueryResultRow } from "pg";

const globalForDb = globalThis as unknown as {
  __atomsPool?: Pool;
  __atomsSchemaPromise?: Promise<void>;
};

function getPool(): Pool {
  if (globalForDb.__atomsPool) return globalForDb.__atomsPool;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }

  const isLocal = /(localhost|127\.0\.0\.1)/.test(connectionString);
  const isRailwayInternal = /\.railway\.internal/.test(connectionString);
  const pool = new Pool({
    connectionString,
    max: 6,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ssl: isLocal || isRailwayInternal ? undefined : { rejectUnauthorized: false },
  });
  pool.on("error", (error) => {
    console.error("[db] idle client error", error);
  });

  globalForDb.__atomsPool = pool;
  return pool;
}

async function createPlatformSchema(client: PoolClient): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS projects (
        id text PRIMARY KEY,
        name text NOT NULL,
        schema_name text NOT NULL UNIQUE,
        schema_snapshot jsonb NOT NULL DEFAULT '{"tables":[]}'::jsonb,
        schema_revision integer NOT NULL DEFAULT 0,
        current_version_id text,
        published_version_id text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS messages (
        id text PRIMARY KEY,
        project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        role text NOT NULL CHECK (role IN ('user', 'assistant')),
        content text NOT NULL,
        images jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      ALTER TABLE messages ADD COLUMN IF NOT EXISTS images jsonb NOT NULL DEFAULT '[]'::jsonb;

      CREATE TABLE IF NOT EXISTS versions (
        id text PRIMARY KEY,
        project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        number integer NOT NULL,
        html text NOT NULL,
        schema_snapshot jsonb NOT NULL DEFAULT '{"tables":[]}'::jsonb,
        summary text,
        parent_version_id text,
        source_run_id text,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (project_id, number)
      );

      ALTER TABLE versions ADD COLUMN IF NOT EXISTS files jsonb;

      CREATE TABLE IF NOT EXISTS agent_runs (
        id text PRIMARY KEY,
        project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        status text NOT NULL DEFAULT 'running',
        input_message_id text,
        started_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        usage jsonb,
        error text
      );

      CREATE TABLE IF NOT EXISTS agent_tasks (
        id text PRIMARY KEY,
        run_id text NOT NULL,
        project_id text NOT NULL,
        task_index integer NOT NULL,
        role_title text NOT NULL,
        capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
        worker_spec jsonb NOT NULL,
        status text NOT NULL DEFAULT 'running',
        result jsonb,
        usage jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz
      );

      CREATE TABLE IF NOT EXISTS agent_events (
        id bigserial PRIMARY KEY,
        run_id text NOT NULL,
        project_id text NOT NULL,
        task_id text,
        seq integer NOT NULL,
        type text NOT NULL,
        payload jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id text PRIMARY KEY,
        project_id text NOT NULL,
        run_id text,
        task_id text,
        kind text NOT NULL,
        type text,
        name text,
        title text,
        content text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS title text;
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS type text;
      ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS name text;
      -- Legacy rows stored the artifact category in kind and had no title. Move
      -- that category to type, derive name from title, and use kind for the file
      -- type (legacy content was markdown).
      UPDATE artifacts SET
        type = 'markdown',
        name = COALESCE(name, title),
        kind = 'markdown'
      WHERE kind NOT IN ('markdown', 'json', 'text', 'code', 'html', 'csv');
      UPDATE artifacts SET type = 'markdown'
      WHERE type IS NULL OR type NOT IN ('markdown', 'json', 'text', 'code', 'html', 'csv');
      UPDATE artifacts SET name = COALESCE(name, title) WHERE name IS NULL;

      CREATE TABLE IF NOT EXISTS app_schema_migrations (
        id bigserial PRIMARY KEY,
        project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        revision integer NOT NULL,
        statements jsonb NOT NULL DEFAULT '[]'::jsonb,
        applied_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_versions_project ON versions(project_id, number DESC);
      CREATE INDEX IF NOT EXISTS idx_runs_project ON agent_runs(project_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_run ON agent_tasks(run_id, task_index);
      CREATE INDEX IF NOT EXISTS idx_events_run ON agent_events(run_id, seq);
      CREATE INDEX IF NOT EXISTS idx_events_project ON agent_events(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id, created_at);
    `);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function ensurePlatformSchema(): Promise<void> {
  if (!globalForDb.__atomsSchemaPromise) {
    globalForDb.__atomsSchemaPromise = (async () => {
      const client = await getPool().connect();
      try {
        await createPlatformSchema(client);
      } finally {
        client.release();
      }
    })().catch((error) => {
      globalForDb.__atomsSchemaPromise = undefined;
      throw error;
    });
  }
  await globalForDb.__atomsSchemaPromise;
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[],
): Promise<T[]> {
  await ensurePlatformSchema();
  const result = await getPool().query<T>(sql, params);
  return result.rows;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  await ensurePlatformSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw error;
  } finally {
    client.release();
  }
}

export function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
}
