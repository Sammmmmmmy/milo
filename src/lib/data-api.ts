import { dbQuery } from "./db";
import { getProject } from "./repo";
import {
  isKnownColumn,
  isKnownTable,
  qualifiedTable,
  quoteIdent,
} from "./schema";
import type { SchemaSnapshot, TableDef } from "./types";

export type DataApiResult =
  | { ok: true; result: unknown }
  | { ok: false; error: string };

type Row = Record<string, unknown>;

function normalizeValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object") return JSON.stringify(value);
  return value;
}

function normalizeRow(row: Row): Row {
  const result: Row = {};
  for (const [key, value] of Object.entries(row)) result[key] = normalizeValue(value);
  return result;
}

function normalizeRows(rows: Row[]): Row[] {
  return rows.map(normalizeRow);
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function allowedReadColumns(table: TableDef): Set<string> {
  return new Set(["id", "created_at", ...table.columns.map((column) => column.name)]);
}

function allowedWriteColumns(table: TableDef): Set<string> {
  return new Set(table.columns.map((column) => column.name));
}

function buildWhere(
  table: TableDef,
  whereInput: unknown,
  params: unknown[],
): { sql: string; error?: string } {
  if (!whereInput || typeof whereInput !== "object" || Array.isArray(whereInput)) {
    return { sql: "" };
  }
  const allowed = allowedReadColumns(table);
  const clauses: string[] = [];
  for (const [column, value] of Object.entries(whereInput as Row)) {
    if (!allowed.has(column)) {
      return { sql: "", error: `Unknown column in where: ${column}` };
    }
    if (value === undefined) continue;
    params.push(normalizeValue(value));
    clauses.push(`${quoteIdent(column)} = $${params.length}`);
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "" };
}

function parseListOptions(options: unknown): { where?: unknown; order?: unknown; limit?: unknown } {
  if (!options || typeof options !== "object" || Array.isArray(options)) return {};
  const record = options as Row;
  return { where: record.where, order: record.order, limit: record.limit };
}

export async function queryAppData(
  projectId: string,
  method: string,
  tableName: string,
  args: unknown[],
): Promise<DataApiResult> {
  const project = await getProject(projectId);
  if (!project) return { ok: false, error: "Project not found" };

  const table = isKnownTable(project.schemaSnapshot, tableName);
  if (!table) return { ok: false, error: `Unknown table: ${tableName}` };

  const qualified = qualifiedTable(project.schemaName, table.name);
  const readColumns = allowedReadColumns(table);
  const writeColumns = allowedWriteColumns(table);

  try {
    switch (method) {
      case "list": {
        const options = parseListOptions(args[0]);
        const params: unknown[] = [];
        const where = buildWhere(table, options.where, params);
        if (where.error) return { ok: false, error: where.error };
        let sql = `SELECT * FROM ${qualified} ${where.sql}`;
        if (options.order && typeof options.order === "object" && !Array.isArray(options.order)) {
          const entries = Object.entries(options.order as Row);
          if (entries.length) {
            const [column, direction] = entries[0];
            if (!readColumns.has(column)) {
              return { ok: false, error: `Unknown column in order: ${column}` };
            }
            const dir = String(direction).toLowerCase() === "asc" ? "ASC" : "DESC";
            sql += ` ORDER BY ${quoteIdent(column)} ${dir}`;
          }
        }
        let limit = 500;
        if (typeof options.limit === "number" && Number.isFinite(options.limit)) {
          limit = Math.min(Math.max(Math.floor(options.limit), 1), 500);
        }
        sql += ` LIMIT ${limit}`;
        const rows = await dbQuery<Row>(sql, params);
        return { ok: true, result: normalizeRows(rows) };
      }

      case "get": {
        const id = args[0];
        if (!isUuid(id)) return { ok: false, error: "Invalid id" };
        const rows = await dbQuery<Row>(`SELECT * FROM ${qualified} WHERE "id" = $1`, [id]);
        return { ok: true, result: rows[0] ? normalizeRow(rows[0]) : null };
      }

      case "insert": {
        const rowInput = args[0];
        if (!rowInput || typeof rowInput !== "object" || Array.isArray(rowInput)) {
          return { ok: false, error: "insert expects a row object" };
        }
        const entries = Object.entries(rowInput as Row).filter(
          ([key, value]) => value !== undefined && writeColumns.has(key),
        );
        if (!entries.length) {
          return { ok: false, error: "insert has no writable fields" };
        }
        const columns = entries.map(([key]) => quoteIdent(key)).join(", ");
        const placeholders = entries.map((_, index) => `$${index + 1}`).join(", ");
        const params = entries.map(([, value]) => normalizeValue(value));
        const rows = await dbQuery<Row>(
          `INSERT INTO ${qualified} (${columns}) VALUES (${placeholders}) RETURNING *`,
          params,
        );
        return { ok: true, result: normalizeRow(rows[0]) };
      }

      case "update": {
        const id = args[0];
        const patch = args[1];
        if (!isUuid(id)) return { ok: false, error: "Invalid id" };
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
          return { ok: false, error: "update expects a patch object" };
        }
        const entries = Object.entries(patch as Row).filter(
          ([key, value]) => value !== undefined && writeColumns.has(key),
        );
        if (!entries.length) return { ok: false, error: "update has no writable fields" };
        const assignments = entries
          .map(([key], index) => `${quoteIdent(key)} = $${index + 2}`)
          .join(", ");
        const params: unknown[] = [id, ...entries.map(([, value]) => normalizeValue(value))];
        const rows = await dbQuery<Row>(
          `UPDATE ${qualified} SET ${assignments} WHERE "id" = $1 RETURNING *`,
          params,
        );
        return { ok: true, result: rows[0] ? normalizeRow(rows[0]) : null };
      }

      case "delete": {
        const id = args[0];
        if (!isUuid(id)) return { ok: false, error: "Invalid id" };
        const rows = await dbQuery<Row>(
          `DELETE FROM ${qualified} WHERE "id" = $1 RETURNING *`,
          [id],
        );
        return { ok: true, result: rows[0] ? normalizeRow(rows[0]) : null };
      }

      case "count": {
        const options = parseListOptions(args[0]);
        const params: unknown[] = [];
        const where = buildWhere(table, options.where, params);
        if (where.error) return { ok: false, error: where.error };
        const rows = await dbQuery<{ count: number }>(
          `SELECT count(*)::int AS count FROM ${qualified} ${where.sql}`,
          params,
        );
        return { ok: true, result: Number(rows[0]?.count ?? 0) };
      }

      case "increment": {
        const id = args[0];
        const column = args[1];
        const deltaInput = args[2];
        if (!isUuid(id)) return { ok: false, error: "Invalid id" };
        if (typeof column !== "string") return { ok: false, error: "increment expects a column" };
        if (!writeColumns.has(column)) return { ok: false, error: `Unknown column: ${column}` };
        const columnDef = isKnownColumn(table, column);
        if (!columnDef || (columnDef.type !== "integer" && columnDef.type !== "number")) {
          return { ok: false, error: `Column "${column}" is not numeric` };
        }
        const delta = typeof deltaInput === "number" && Number.isFinite(deltaInput) ? deltaInput : 1;
        const rows = await dbQuery<Row>(
          `UPDATE ${qualified} SET ${quoteIdent(column)} = COALESCE(${quoteIdent(column)}, 0) + $2 WHERE "id" = $1 RETURNING *`,
          [id, delta],
        );
        return { ok: true, result: rows[0] ? normalizeRow(rows[0]) : null };
      }

      default:
        return { ok: false, error: `Unknown data method: ${method}` };
    }
  } catch (error) {
    console.error("[data-api] error", method, tableName, error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Database request failed",
    };
  }
}

export async function getSchemaForProject(projectId: string): Promise<SchemaSnapshot | null> {
  const project = await getProject(projectId);
  return project?.schemaSnapshot ?? null;
}
