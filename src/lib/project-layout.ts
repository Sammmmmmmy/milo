/**
 * Generated project layout (option B):
 *
 *   app/frontend/                  Vite + React project root
 *     src/
 *       api/                       generated interface layer (one request function per API + contract)
 *         request.js               list_films() / create_films() / ...
 *         api.md
 *         openapi.json
 *         schema.json
 *       components/ ...
 *
 * There is no standalone server/ folder for new projects: the server runtime is
 * platform-managed (registered App API + Data API), and the interface layer lives
 * with the React project under src/api.
 *
 * Legacy projects keep their root-level package.json/src/ + server/ layout.
 */
export type ProjectLayout = "app" | "legacy";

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
  if (paths.some((path) => path.startsWith(APP_FRONTEND_ROOT))) return "app";
  if (paths.some((path) => path === "package.json" || path.startsWith("src/"))) return "legacy";
  return "app";
}

export function frontendRoot(layout: ProjectLayout): string {
  return layout === "app" ? APP_FRONTEND_ROOT : "";
}

/** Flat request functions generated for the app. */
export function apiWrapperPath(layout: ProjectLayout): string {
  return layout === "app" ? "app/frontend/src/api/request.js" : "src/lib/api.js";
}

/** Where interface docs/contracts are generated. */
export function apiContractDir(layout: ProjectLayout): string {
  return layout === "app" ? "app/frontend/src/api/" : LEGACY_SERVER_ROOT;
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
