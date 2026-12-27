import { clientMethodLabel, requestFunctionName } from "./app-api-client-spec";
import { queryAppData } from "./data-api";
import { getProject } from "./repo";
import type { Project, SchemaSnapshot, TableDef } from "./types";

/**
 * App API layer: a registered REST wrapper over the existing Data API.
 *
 * - The underlying Data API (`/api/apps/:id/data` + `queryAppData`) remains
 *   the single implementation of persistence.
 * - This module registers per-table REST routes (GET/POST/PATCH/DELETE) on top
 *   of it. The HTTP dispatcher, the generated OpenAPI spec and server/api.md
 *   all read from the same registry, so the documented interface is the real
 *   interface.
 * - No arbitrary per-app server code is executed: every route maps to a
 *   validated operation in the platform's data layer.
 */

export type AppApiHttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

export type AppApiOperation =
  | "list"
  | "get"
  | "insert"
  | "update"
  | "delete"
  | "count"
  | "increment";

export type AppApiQueryParam = {
  name: string;
  description: string;
  example?: string;
};

export type AppApiRequestBody = {
  description: string;
  example: unknown;
};

export type AppApiRequestContext = {
  projectId: string;
  table: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
};

export type AppApiRoute = {
  id: string;
  method: AppApiHttpMethod;
  operation: AppApiOperation;
  table: string;
  /** Full documented path with actual projectId; `{id}` is a row id placeholder. */
  path: string;
  /** Relative path segments for matching, e.g. ["films", ":id"]. */
  matchSegments: string[];
  operationId: string;
  /** Generated SDK method on `window.Molecule.api`, e.g. films.list. */
  clientMethod: string;
  /** Flat request function in src/lib/api.js, e.g. list_films. */
  requestFunction: string;
  summary: string;
  description: string;
  query?: AppApiQueryParam[];
  body?: AppApiRequestBody;
  responseExample: unknown;
  handler: (ctx: AppApiRequestContext) => Promise<{ result: unknown; status?: number }>;
};

export class AppApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sampleValue(type: string): unknown {
  switch (type) {
    case "integer":
    case "number":
      return 1;
    case "boolean":
      return true;
    case "timestamp":
      return new Date().toISOString();
    default:
      return "sample";
  }
}

function sampleRow(table: TableDef): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const column of table.columns.slice(0, 3)) row[column.name] = sampleValue(column.type);
  return row;
}

function sampleId(): string {
  return "00000000-0000-4000-8000-000000000000";
}

function whereDescription(): string {
  return "JSON-encoded equality filters, e.g. where={\"status\":\"watched\"}";
}

function parseJsonObject(raw: string | undefined, label: string): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new AppApiError(400, `${label} must be valid JSON`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppApiError(400, `${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function parseListOptions(query: Record<string, string>): {
  where?: Record<string, unknown>;
  order?: Record<string, string>;
  limit?: number;
} {
  const options: { where?: Record<string, unknown>; order?: Record<string, string>; limit?: number } = {};
  const where = parseJsonObject(query.where, "where");
  if (where) options.where = where;
  if (query.order) {
    const [column, directionRaw] = query.order.split(":");
    if (!column) throw new AppApiError(400, "order must look like column:asc or column:desc");
    const direction = (directionRaw || "desc").toLowerCase();
    if (direction !== "asc" && direction !== "desc") {
      throw new AppApiError(400, "order direction must be asc or desc");
    }
    options.order = { [column]: direction };
  }
  if (query.limit !== undefined && query.limit !== "") {
    const limit = Number(query.limit);
    if (!Number.isFinite(limit)) throw new AppApiError(400, "limit must be a number");
    options.limit = Math.floor(limit);
  }
  return options;
}

async function callData(
  projectId: string,
  operation: AppApiOperation,
  table: string,
  args: unknown[],
): Promise<unknown> {
  const result = await queryAppData(projectId, operation, table, args);
  if (!result.ok) throw new AppApiError(400, result.error);
  return result.result;
}

function requireRowId(ctx: AppApiRequestContext): string {
  const id = ctx.params.id;
  if (!id) throw new AppApiError(400, "Missing row id");
  return id;
}

/**
 * Build the registered routes for a project from its REAL schema. Called both
 * by the HTTP dispatcher and by the server-contract generator.
 */
export function buildAppApiRoutes(project: Pick<Project, "id" | "schemaSnapshot">): AppApiRoute[] {
  const projectId = project.id;
  const base = `/api/apps/${projectId}/api`;
  const routes: AppApiRoute[] = [];

  for (const table of project.schemaSnapshot.tables) {
    const tableName = table.name;
    const row = sampleRow(table);
    const id = sampleId();
    const orderColumn = table.columns[0]?.name ?? "created_at";
    const whereColumn = table.columns[0]?.name ?? "id";

    routes.push({
      id: `${tableName}.list`,
      method: "GET",
      operation: "list",
      table: tableName,
      path: `${base}/${tableName}`,
      matchSegments: [tableName],
      operationId: `${tableName}_list`,
      clientMethod: clientMethodLabel(tableName, "list"),
      requestFunction: requestFunctionName(tableName, "list"),
      summary: `List ${tableName}`,
      description: "List rows from the table. Supports where/order/limit query parameters.",
      query: [
        { name: "where", description: whereDescription(), example: JSON.stringify({ [whereColumn]: sampleRow(table)[whereColumn] ?? "sample" }) },
        { name: "order", description: "Sort as column:asc or column:desc", example: `${orderColumn}:desc` },
        { name: "limit", description: "Maximum rows (1–500; default 500)", example: "50" },
      ],
      responseExample: [row],
      handler: async (ctx) => ({
        result: await callData(projectId, "list", tableName, [parseListOptions(ctx.query)]),
      }),
    });

    routes.push({
      id: `${tableName}.count`,
      method: "GET",
      operation: "count",
      table: tableName,
      path: `${base}/${tableName}/count`,
      matchSegments: [tableName, "count"],
      operationId: `${tableName}_count`,
      clientMethod: clientMethodLabel(tableName, "count"),
      requestFunction: requestFunctionName(tableName, "count"),
      summary: `Count ${tableName}`,
      description: "Count rows, optionally filtered by where.",
      query: [{ name: "where", description: whereDescription(), example: JSON.stringify({ [whereColumn]: row[whereColumn] ?? "sample" }) }],
      responseExample: 1,
      handler: async (ctx) => {
        const where = parseJsonObject(ctx.query.where, "where");
        return { result: await callData(projectId, "count", tableName, [where ? { where } : {}]) };
      },
    });

    routes.push({
      id: `${tableName}.get`,
      method: "GET",
      operation: "get",
      table: tableName,
      path: `${base}/${tableName}/{id}`,
      matchSegments: [tableName, ":id"],
      operationId: `${tableName}_get`,
      clientMethod: clientMethodLabel(tableName, "get"),
      requestFunction: requestFunctionName(tableName, "get"),
      summary: `Get one ${tableName} row`,
      description: "Fetch a single row by id. Returns 404 when it does not exist.",
      responseExample: { id, ...row },
      handler: async (ctx) => {
        const rowId = requireRowId(ctx);
        const result = await callData(projectId, "get", tableName, [rowId]);
        if (result == null) throw new AppApiError(404, `${tableName} row not found`);
        return { result };
      },
    });

    routes.push({
      id: `${tableName}.insert`,
      method: "POST",
      operation: "insert",
      table: tableName,
      path: `${base}/${tableName}`,
      matchSegments: [tableName],
      operationId: `${tableName}_insert`,
      clientMethod: clientMethodLabel(tableName, "insert"),
      requestFunction: requestFunctionName(tableName, "insert"),
      summary: `Create a ${tableName} row`,
      description: "Insert a row. Only schema columns are accepted; id and created_at are generated by the platform.",
      body: { description: "Row object using the table's writable columns", example: row },
      responseExample: { id, ...row },
      handler: async (ctx) => {
        if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
          throw new AppApiError(400, "Request body must be a row object");
        }
        return {
          result: await callData(projectId, "insert", tableName, [ctx.body]),
          status: 201,
        };
      },
    });

    routes.push({
      id: `${tableName}.update`,
      method: "PATCH",
      operation: "update",
      table: tableName,
      path: `${base}/${tableName}/{id}`,
      matchSegments: [tableName, ":id"],
      operationId: `${tableName}_update`,
      clientMethod: clientMethodLabel(tableName, "update"),
      requestFunction: requestFunctionName(tableName, "update"),
      summary: `Update a ${tableName} row`,
      description: "Partially update a row by id. Returns 404 when it does not exist.",
      body: { description: "Patch object with fields to change", example: Object.fromEntries(Object.entries(row).slice(0, 1)) },
      responseExample: { id, ...row },
      handler: async (ctx) => {
        const rowId = requireRowId(ctx);
        if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
          throw new AppApiError(400, "Request body must be a patch object");
        }
        const result = await callData(projectId, "update", tableName, [rowId, ctx.body]);
        if (result == null) throw new AppApiError(404, `${tableName} row not found`);
        return { result };
      },
    });

    routes.push({
      id: `${tableName}.delete`,
      method: "DELETE",
      operation: "delete",
      table: tableName,
      path: `${base}/${tableName}/{id}`,
      matchSegments: [tableName, ":id"],
      operationId: `${tableName}_delete`,
      clientMethod: clientMethodLabel(tableName, "delete"),
      requestFunction: requestFunctionName(tableName, "delete"),
      summary: `Delete a ${tableName} row`,
      description: "Delete a row by id. Returns the deleted row, or 404 when it does not exist.",
      responseExample: { id, ...row },
      handler: async (ctx) => {
        const rowId = requireRowId(ctx);
        const result = await callData(projectId, "delete", tableName, [rowId]);
        if (result == null) throw new AppApiError(404, `${tableName} row not found`);
        return { result };
      },
    });

    const numericColumn = table.columns.find(
      (column) => column.type === "integer" || column.type === "number",
    );
    if (numericColumn) {
      routes.push({
        id: `${tableName}.increment`,
        method: "POST",
        operation: "increment",
        table: tableName,
        path: `${base}/${tableName}/{id}/increment`,
        matchSegments: [tableName, ":id", "increment"],
        operationId: `${tableName}_increment`,
        clientMethod: clientMethodLabel(tableName, "increment"),
        requestFunction: requestFunctionName(tableName, "increment"),
        summary: `Increment a numeric ${tableName} column`,
        description: `Atomically add delta to a numeric column (for example \`${numericColumn.name}\`).`,
        body: {
          description: "column (string) and delta (number, default 1)",
          example: { column: numericColumn.name, delta: 1 },
        },
        responseExample: { id, ...row },
        handler: async (ctx) => {
          const rowId = requireRowId(ctx);
          const body = ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)
            ? (ctx.body as Record<string, unknown>)
            : {};
          const column = typeof body.column === "string" ? body.column : "";
          const delta = typeof body.delta === "number" && Number.isFinite(body.delta) ? body.delta : 1;
          if (!column) throw new AppApiError(400, "Request body must include a column");
          const result = await callData(projectId, "increment", tableName, [rowId, column, delta]);
          if (result == null) throw new AppApiError(404, `${tableName} row not found`);
          return { result };
        },
      });
    }
  }
  return routes;
}

function matchRoute(
  routes: AppApiRoute[],
  method: string,
  segments: string[],
): { route: AppApiRoute; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method) continue;
    if (route.matchSegments.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    for (let index = 0; index < route.matchSegments.length; index += 1) {
      const pattern = route.matchSegments[index];
      if (pattern.startsWith(":")) {
        params[pattern.slice(1)] = decodeURIComponent(segments[index]);
      } else if (pattern !== segments[index]) {
        matched = false;
        break;
      }
    }
    if (matched) return { route, params };
  }
  return null;
}

export type AppApiDispatchResult =
  | { ok: true; status: number; result: unknown }
  | { ok: false; status: number; error: string };

export async function dispatchAppApiRequest(input: {
  projectId: string;
  method: string;
  segments: string[];
  query: Record<string, string>;
  body: unknown;
}): Promise<AppApiDispatchResult> {
  const project = await getProject(input.projectId);
  if (!project) return { ok: false, status: 404, error: "Project not found" };
  const method = input.method.toUpperCase();
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) {
    return { ok: false, status: 405, error: `Method ${method} is not supported` };
  }
  const routes = buildAppApiRoutes(project);
  const matched = matchRoute(routes, method, input.segments);
  if (!matched) {
    return { ok: false, status: 404, error: "Endpoint not found. See the registered App API routes in server/api.md." };
  }
  try {
    const output = await matched.route.handler({
      projectId: input.projectId,
      table: matched.route.table,
      params: matched.params,
      query: input.query,
      body: input.body,
    });
    return { ok: true, status: output.status ?? 200, result: output.result };
  } catch (error) {
    if (error instanceof AppApiError) {
      return { ok: false, status: error.status, error: error.message };
    }
    console.error("[app-api] route failed", matched.route.id, error);
    return { ok: false, status: 500, error: "App API request failed" };
  }
}

export function schemaForContract(schema: SchemaSnapshot): SchemaSnapshot {
  return schema;
}
