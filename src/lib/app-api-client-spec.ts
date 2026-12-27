import type { SchemaSnapshot } from "./types";

/**
 * Browser-safe description of the registered App API methods.
 * Used to generate `window.Molecule.api.<table>.<method>()` in the app iframe,
 * and to document the exact SDK method for each REST route.
 */

export type AppApiClientMethodName =
  | "list"
  | "get"
  | "create"
  | "update"
  | "delete"
  | "count"
  | "increment";

export type AppApiOperationName =
  | "list"
  | "get"
  | "insert"
  | "update"
  | "delete"
  | "count"
  | "increment";

export type AppApiClientMethod = {
  name: AppApiClientMethodName;
  operation: AppApiOperationName;
  httpMethod: "GET" | "POST" | "PATCH" | "DELETE";
  /** Path relative to /api/apps/<projectId>/api */
  path: string;
  /** True for operations with a numeric column (increment). */
  numericColumn?: string;
};

export type AppApiClientResource = {
  table: string;
  methods: AppApiClientMethod[];
};

export function clientMethodName(operation: AppApiOperationName): AppApiClientMethodName {
  switch (operation) {
    case "insert":
      return "create";
    case "delete":
      return "delete";
    default:
      return operation;
  }
}

export function buildAppApiClientSpec(schema: SchemaSnapshot): AppApiClientResource[] {
  return schema.tables.map((table) => {
    const tableName = table.name;
    const numericColumn = table.columns.find(
      (column) => column.type === "integer" || column.type === "number",
    )?.name;
    const methods: AppApiClientMethod[] = [
      { name: "list", operation: "list", httpMethod: "GET", path: `/${tableName}` },
      { name: "get", operation: "get", httpMethod: "GET", path: `/${tableName}/{id}` },
      { name: "create", operation: "insert", httpMethod: "POST", path: `/${tableName}` },
      { name: "update", operation: "update", httpMethod: "PATCH", path: `/${tableName}/{id}` },
      { name: "delete", operation: "delete", httpMethod: "DELETE", path: `/${tableName}/{id}` },
      { name: "count", operation: "count", httpMethod: "GET", path: `/${tableName}/count` },
    ];
    if (numericColumn) {
      methods.push({
        name: "increment",
        operation: "increment",
        httpMethod: "POST",
        path: `/${tableName}/{id}/increment`,
        numericColumn,
      });
    }
    return { table: tableName, methods };
  });
}

/** Human-readable SDK method name for docs, e.g. `films.list`. */
export function clientMethodLabel(table: string, operation: AppApiOperationName): string {
  return `${table}.${clientMethodName(operation)}`;
}

/** Generate the `window.Molecule.api` object literal for the injected SDK. */
export function buildApiClientScript(schema: SchemaSnapshot | null | undefined): string {
  const resources = schema?.tables?.length ? buildAppApiClientSpec(schema) : [];
  const resourceEntries = resources.map((resource) => {
    const tableLiteral = JSON.stringify(resource.table);
    const methods = resource.methods.map((method) => {
      const path = method.path
        .split("{id}")
        .map((part) => JSON.stringify(part))
        .join(" + encodeURIComponent(id) + ");
      switch (method.name) {
        case "list":
          return `list: function (options) { return apiRequest("GET", ${path}, { query: options || {} }); }`;
        case "get":
          return `get: function (id) { return apiRequest("GET", ${path}); }`;
        case "create":
          return `create: function (row) { return apiRequest("POST", ${path}, { body: row || {} }); }`;
        case "update":
          return `update: function (id, patch) { return apiRequest("PATCH", ${path}, { body: patch || {} }); }`;
        case "delete":
          return `delete: function (id) { return apiRequest("DELETE", ${path}); }`;
        case "count":
          return `count: function (options) { return apiRequest("GET", ${path}, { query: options || {} }); }`;
        case "increment":
          return `increment: function (id, column, delta) { return apiRequest("POST", ${path}, { body: { column: column, delta: delta == null ? 1 : delta } }); }`;
        default:
          return "";
      }
    });
    return `${tableLiteral}: { ${methods.filter(Boolean).join(", ")} }`;
  });
  return `{
    ${resourceEntries.join(",\n    ")}
  }`;
}
