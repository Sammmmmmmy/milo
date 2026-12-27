/**
 * Generated project layout (option B, without a redundant frontend/ layer):
 *
 *   app/                           Vite + React project root
 *     package.json
 *     vite.config.js
 *     index.html
 *     src/
 *       api/                       generated interface layer
 *         request.js               list_films() / create_films() / ...
 *         api.md
 *         openapi.json
 *         schema.json
 *       components/ ...
 *
 * There is no standalone server/ or frontend/ layer: the server runtime is
 * platform-managed (registered App API + Data API), and the interface layer
 * lives inside the React source at src/api.
 *
 * Compatibility:
 *  - "app-frontend": projects generated during the earlier B iteration
 *    (app/frontend/src/...); kept buildable and editable.
 *  - "legacy": older root-level package.json/src/ + server/ layout.
 */
export type ProjectLayout = "app" | "app-frontend" | "legacy";

export const APP_ROOT = "app/";
export const APP_FRONTEND_ROOT = "app/frontend/";
export const LEGACY_SERVER_ROOT = "server/";

export function mustBeClientFilePath(path: string): boolean {
  return (
    path !== "" &&
    !path.startsWith("server/") &&
    !path.startsWith("app/server/") &&
    !path.startsWith(".atoms/") &&
    !path.includes("..")
  );
}

export function isGeneratedApiWrapperPath(path: string): boolean {
  return path.endsWith("src/api/request.js") || path.endsWith("src/lib/api.js");
}

/** Detect the layout from the project files. Empty new workspaces default to the app layout. */
export function layoutForFiles(files: Record<string, string> | null | undefined): ProjectLayout {
  const paths = Object.keys(files ?? {});
  if (paths.length === 0) return "app";
  if (paths.some((path) => path.startsWith(APP_FRONTEND_ROOT))) return "app-frontend";
  if (paths.some((path) => path.startsWith(APP_ROOT))) return "app";
  if (paths.some((path) => path === "package.json" || path.startsWith("src/"))) return "legacy";
  return "app";
}

export function frontendRoot(layout: ProjectLayout): string {
  if (layout === "app") return APP_ROOT;
  if (layout === "app-frontend") return APP_FRONTEND_ROOT;
  return "";
}

/** Flat request functions generated for the app. */
export function apiWrapperPath(layout: ProjectLayout): string {
  return layout === "legacy" ? "src/lib/api.js" : `${frontendRoot(layout)}src/api/request.js`;
}

/** Where interface docs/contracts are generated. */
export function apiContractDir(layout: ProjectLayout): string {
  return layout === "legacy" ? LEGACY_SERVER_ROOT : `${frontendRoot(layout)}src/api/`;
}

/** Contract file paths for a layout. New projects have no standalone server folder. */
export function contractFilePaths(layout: ProjectLayout): {
  readme: string | null;
  api: string;
  openapi: string;
  schema: string;
} {
  const dir = apiContractDir(layout);
  return {
    readme: layout === "legacy" ? `${dir}README.md` : null,
    api: `${dir}api.md`,
    openapi: `${dir}openapi.json`,
    schema: `${dir}schema.json`,
  };
}
