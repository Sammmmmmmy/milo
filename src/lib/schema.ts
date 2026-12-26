import { z } from "zod";
import type { ColumnType, SchemaSnapshot, TableColumn, TableDef } from "./types";

export const COLUMN_TYPES: ColumnType[] = [
  "text",
  "integer",
  "number",
  "boolean",
  "timestamp",
];

export const IDENTIFIER_RE = /^[a-z][a-z0-9_]{0,30}$/;
const RESERVED_TABLES = new Set([
  "user",
  "users",
  "team",
  "teams",
  "account",
  "accounts",
  "session",
  "sessions",
  "role",
  "roles",
  "device",
  "devices",
  "voter",
  "voters",
  "identity",
  "identities",
]);
const RESERVED_COLUMNS = new Set(["id", "created_at"]);

export const columnInputSchema = z.object({
  name: z.string().regex(IDENTIFIER_RE, "column name must be snake_case"),
  type: z.enum(["text", "integer", "number", "boolean", "timestamp"]),
});

export const tableInputSchema = z.object({
  name: z.string().regex(IDENTIFIER_RE, "table name must be snake_case"),
  columns: z.array(columnInputSchema).min(1).max(8),
});

export const schemaInputSchema = z.object({
  tables: z.array(tableInputSchema).max(4),
});

export type SchemaInput = z.infer<typeof schemaInputSchema>;

export function validateSchemaTables(tables: TableDef[]): string[] {
  const errors: string[] = [];
  const tableNames = new Set<string>();

  if (tables.length > 4) errors.push("At most 4 tables are supported.");
  for (const table of tables) {
    if (!IDENTIFIER_RE.test(table.name)) {
      errors.push(`Invalid table name "${table.name}".`);
    }
    if (RESERVED_TABLES.has(table.name)) {
      errors.push(
        `Table "${table.name}" is not allowed: no auth/users/teams tables in this platform.`,
      );
    }
    if (tableNames.has(table.name)) errors.push(`Duplicate table "${table.name}".`);
    tableNames.add(table.name);

    if (!table.columns.length) errors.push(`Table "${table.name}" needs at least one column.`);
    if (table.columns.length > 8) errors.push(`Table "${table.name}" has too many columns (max 8).`);
    const columnNames = new Set<string>();
    for (const column of table.columns) {
      if (!IDENTIFIER_RE.test(column.name)) {
        errors.push(`Invalid column name "${table.name}.${column.name}".`);
      }
      if (RESERVED_COLUMNS.has(column.name)) {
        errors.push(
          `Column "${table.name}.${column.name}" is auto-managed; do not declare id or created_at.`,
        );
      }
      if (!COLUMN_TYPES.includes(column.type)) {
        errors.push(`Invalid type "${column.type}" on "${table.name}.${column.name}".`);
      }
      if (columnNames.has(column.name)) {
        errors.push(`Duplicate column "${table.name}.${column.name}".`);
      }
      columnNames.add(column.name);
    }
  }
  return errors;
}

export function quoteIdent(name: string): string {
  if (!IDENTIFIER_RE.test(name)) throw new Error(`Unsafe identifier: ${name}`);
  return `"${name}"`;
}

export function quoteSchema(name: string): string {
  if (!/^app_[a-z0-9_]+$/.test(name)) throw new Error(`Unsafe schema name: ${name}`);
  return `"${name}"`;
}

export function sqlType(type: ColumnType): string {
  switch (type) {
    case "text":
      return "text";
    case "integer":
      return "integer";
    case "number":
      return "double precision";
    case "boolean":
      return "boolean";
    case "timestamp":
      return "timestamptz";
  }
}

export function qualifiedTable(schemaName: string, tableName: string): string {
  return `${quoteSchema(schemaName)}.${quoteIdent(tableName)}`;
}

/**
 * Additive-only schema diff. The next schema must contain all current tables and
 * columns with the same types. Only new tables / new columns are allowed.
 */
export function diffSchema(
  current: SchemaSnapshot,
  next: SchemaSnapshot,
): { errors: string[]; statements: string[]; changed: boolean } {
  const errors = validateSchemaTables(next.tables);
  if (errors.length) return { errors, statements: [], changed: false };

  const currentTables = new Map(current.tables.map((table) => [table.name, table]));
  const nextTables = new Map(next.tables.map((table) => [table.name, table]));
  const statements: string[] = [];

  for (const [name, table] of currentTables) {
    const nextTable = nextTables.get(name);
    if (!nextTable) {
      errors.push(`Additive-only: table "${name}" cannot be removed.`);
      continue;
    }
    const currentColumns = new Map(table.columns.map((column) => [column.name, column]));
    const nextColumns = new Map(nextTable.columns.map((column) => [column.name, column]));
    for (const [columnName, column] of currentColumns) {
      const nextColumn = nextColumns.get(columnName);
      if (!nextColumn) {
        errors.push(`Additive-only: column "${name}.${columnName}" cannot be removed.`);
      } else if (nextColumn.type !== column.type) {
        errors.push(
          `Additive-only: column "${name}.${columnName}" cannot change type from ${column.type} to ${nextColumn.type}.`,
        );
      }
    }
    for (const [columnName, column] of nextColumns) {
      if (!currentColumns.has(columnName)) {
        statements.push(
          `ALTER TABLE ${qualifiedTable("app_placeholder", name)} ADD COLUMN ${quoteIdent(columnName)} ${sqlType(column.type)}`,
        );
      }
    }
  }

  for (const [name, table] of nextTables) {
    if (!currentTables.has(name)) {
      const columns = table.columns
        .map((column) => `${quoteIdent(column.name)} ${sqlType(column.type)}`)
        .join(", ");
      statements.push(
        `CREATE TABLE ${qualifiedTable("app_placeholder", name)} ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "created_at" timestamptz NOT NULL DEFAULT now(), ${columns})`,
      );
    }
  }

  return {
    errors,
    statements,
    changed: statements.length > 0,
  };
}

/**
 * Build DDL statements for a concrete schema name.
 */
export function buildStatements(
  schemaName: string,
  current: SchemaSnapshot,
  next: SchemaSnapshot,
): { errors: string[]; statements: string[]; changed: boolean } {
  const result = diffSchema(current, next);
  if (result.errors.length) return result;
  const statements = result.statements.map((statement) =>
    statement.replaceAll('"app_placeholder"', quoteSchema(schemaName)),
  );
  if (statements.length) {
    statements.unshift(`CREATE SCHEMA IF NOT EXISTS ${quoteSchema(schemaName)}`);
  }
  return { errors: [], statements, changed: statements.length > 0 };
}

export function normalizeSchema(input: SchemaInput): SchemaSnapshot {
  return {
    tables: input.tables.map((table) => ({
      name: table.name,
      columns: table.columns.map((column) => ({ name: column.name, type: column.type })),
    })),
  };
}

export function isKnownTable(
  schema: SchemaSnapshot,
  table: string,
): TableDef | undefined {
  return schema.tables.find((candidate) => candidate.name === table);
}

export function isKnownColumn(table: TableDef, column: string): TableColumn | undefined {
  return table.columns.find((candidate) => candidate.name === column);
}
