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
  /** Flat generated request function in src/lib/api.js, e.g. list_films. */
  requestFunction: string;
  /** True for operations with a numeric column (increment). */
  numericColumn?: string;
};

export type AppApiClientResource = {
  table: string;
  methods: AppApiClientMethod[];
};

/** Path of the platform-generated per-API request functions in the project. */
export const GENERATED_API_WRAPPER_PATH = "src/lib/api.js";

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

/** Flat request function name for a route, e.g. list_films / create_films / update_high_score. */
export function requestFunctionName(table: string, operation: AppApiOperationName): string {
  return `${clientMethodName(operation)}_${table}`;
}

export function buildAppApiClientSpec(schema: SchemaSnapshot): AppApiClientResource[] {
  return schema.tables.map((table) => {
    const tableName = table.name;
    const numericColumn = table.columns.find(
      (column) => column.type === "integer" || column.type === "number",
    )?.name;
    const methods: AppApiClientMethod[] = [
      {
        name: "list",
        operation: "list",
        httpMethod: "GET",
        path: `/${tableName}`,
        requestFunction: requestFunctionName(tableName, "list"),
      },
      {
        name: "get",
        operation: "get",
        httpMethod: "GET",
        path: `/${tableName}/{id}`,
        requestFunction: requestFunctionName(tableName, "get"),
      },
      {
        name: "create",
        operation: "insert",
        httpMethod: "POST",
        path: `/${tableName}`,
        requestFunction: requestFunctionName(tableName, "insert"),
      },
      {
        name: "update",
        operation: "update",
        httpMethod: "PATCH",
        path: `/${tableName}/{id}`,
        requestFunction: requestFunctionName(tableName, "update"),
      },
      {
        name: "delete",
        operation: "delete",
        httpMethod: "DELETE",
        path: `/${tableName}/{id}`,
        requestFunction: requestFunctionName(tableName, "delete"),
      },
      {
        name: "count",
        operation: "count",
        httpMethod: "GET",
        path: `/${tableName}/count`,
        requestFunction: requestFunctionName(tableName, "count"),
      },
    ];
    if (numericColumn) {
      methods.push({
        name: "increment",
        operation: "increment",
        httpMethod: "POST",
        path: `/${tableName}/{id}/increment`,
        requestFunction: requestFunctionName(tableName, "increment"),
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

/**
 * Generate `src/lib/api.js`: one flat request function per registered API route.
 * Example:
 *   export function list_films(options) { return window.Molecule.api.films.list(options); }
 */
export function buildApiRequestWrappers(schema: SchemaSnapshot | null | undefined): string {
  const resources = schema?.tables?.length ? buildAppApiClientSpec(schema) : [];
  const lines: string[] = [
    "// Auto-generated by Milo from the registered App API route table.",
    "// One request function per API route. Do not edit by hand; it is regenerated on commit_version.",
    "",
  ];
  if (!resources.length) {
    lines.push("// No tables yet. Call commit_schema before using data request functions.", "");
    return lines.join("\n");
  }
  for (const resource of resources) {
    const table = resource.table;
    for (const method of resource.methods) {
      switch (method.name) {
        case "list":
          lines.push(`export function ${method.requestFunction}(options) { return window.Molecule.api.${table}.list(options); }`);
          break;
        case "get":
          lines.push(`export function ${method.requestFunction}(id) { return window.Molecule.api.${table}.get(id); }`);
          break;
        case "create":
          lines.push(`export function ${method.requestFunction}(row) { return window.Molecule.api.${table}.create(row); }`);
          break;
        case "update":
          lines.push(`export function ${method.requestFunction}(id, patch) { return window.Molecule.api.${table}.update(id, patch); }`);
          break;
        case "delete":
          lines.push(`export function ${method.requestFunction}(id) { return window.Molecule.api.${table}.delete(id); }`);
          break;
        case "count":
          lines.push(`export function ${method.requestFunction}(options) { return window.Molecule.api.${table}.count(options); }`);
          break;
        case "increment":
          lines.push(`export function ${method.requestFunction}(id, column, delta) { return window.Molecule.api.${table}.increment(id, column, delta); }`);
          break;
        default:
          break;
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}
