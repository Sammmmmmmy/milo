import { buildApiRequestWrappers } from "./app-api-client-spec";
import { validateAndBuildProject } from "./project-build";
import {
  apiWrapperPath,
  isGeneratedApiWrapperPath,
  layoutForFiles,
  mustBeClientFilePath,
} from "./project-layout";
import { createVersion, getCurrentVersion, getProject, getProjectState } from "./repo";
import { buildServerContractFiles } from "./server-contract";
import type { Version } from "./types";

/**
 * Run-scoped staging workspace for generated React projects.
 *
 * File tools (list/read/search/write/edit/delete) operate on this workspace.
 * A version is only created when the agent explicitly calls commit_version.
 * Workspaces live in process memory: this deployment is a single Railway
 * instance, and uncommitted edits are intentionally discarded between runs.
 */

export type WorkspaceFile = { path: string; bytes: number };

type WorkspaceState = {
  projectId: string;
  baseVersionId: string | null;
  files: Record<string, string>;
  dirty: boolean;
};

const globalForWorkspace = globalThis as unknown as {
  __miloWorkspaces?: Map<string, WorkspaceState>;
};

function store(): Map<string, WorkspaceState> {
  if (!globalForWorkspace.__miloWorkspaces) {
    globalForWorkspace.__miloWorkspaces = new Map();
  }
  return globalForWorkspace.__miloWorkspaces;
}

export function normalizeProjectPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").trim();
}

export function isClientPath(filePath: string): boolean {
  return Boolean(filePath) && mustBeClientFilePath(filePath);
}

function clientFiles(files: Record<string, string> | null | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(files ?? {})) {
    const filePath = normalizeProjectPath(rawPath);
    if (isClientPath(filePath) && typeof content === "string") result[filePath] = content;
  }
  return result;
}

async function seed(projectId: string): Promise<WorkspaceState> {
  const current = await getCurrentVersion(projectId);
  const state: WorkspaceState = {
    projectId,
    baseVersionId: current?.id ?? null,
    files: clientFiles(current?.files),
    dirty: false,
  };
  store().set(projectId, state);
  return state;
}

export async function getWorkspace(projectId: string): Promise<WorkspaceState> {
  const state = store().get(projectId) ?? (await seed(projectId));
  // The per-API request functions are always generated from the current schema.
  // They are part of the project and shipped in versions, but are not user-editable.
  const project = await getProject(projectId);
  const layout = layoutForFiles(state.files);
  const wrapperPath = apiWrapperPath(layout);
  for (const filePath of Object.keys(state.files)) {
    if (isGeneratedApiWrapperPath(filePath) && filePath !== wrapperPath) {
      delete state.files[filePath];
    }
  }
  state.files[wrapperPath] = buildApiRequestWrappers(project?.schemaSnapshot ?? null);
  return state;
}

/** Start a fresh run: discard any previous uncommitted workspace. */
export function resetWorkspace(projectId: string): void {
  store().delete(projectId);
}

export async function listWorkspaceFiles(projectId: string): Promise<{
  files: WorkspaceFile[];
  baseVersionId: string | null;
  dirty: boolean;
}> {
  const state = await getWorkspace(projectId);
  const files = Object.keys(state.files)
    .sort()
    .map((path) => ({ path, bytes: Buffer.byteLength(state.files[path] ?? "", "utf8") }));
  return { files, baseVersionId: state.baseVersionId, dirty: state.dirty };
}

export async function readWorkspaceFile(
  projectId: string,
  rawPath: string,
): Promise<{ ok: true; path: string; content: string; totalLines: number } | { ok: false; error: string }> {
  const state = await getWorkspace(projectId);
  const filePath = normalizeProjectPath(rawPath);
  if (!filePath || !isClientPath(filePath)) return { ok: false, error: "Invalid project path." };
  const content = state.files[filePath];
  if (content === undefined) {
    return { ok: false, error: `File not found: ${filePath}. Use list_files to see workspace files.` };
  }
  return { ok: true, path: filePath, content, totalLines: content.split("\n").length };
}

export async function searchWorkspaceFiles(
  projectId: string,
  query: string,
  options: { regex?: boolean; path?: string; maxMatches?: number } = {},
): Promise<{ ok: true; matches: Array<{ path: string; line: number; text: string }> } | { ok: false; error: string }> {
  const state = await getWorkspace(projectId);
  const trimmed = query.trim();
  if (!trimmed) return { ok: false, error: "Search query is empty." };
  let matcher: RegExp;
  try {
    matcher = new RegExp(options.regex ? trimmed : trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), options.regex ? "i" : "i");
  } catch (error) {
    return { ok: false, error: `Invalid regex: ${error instanceof Error ? error.message : String(error)}` };
  }
  const pathFilter = options.path ? normalizeProjectPath(options.path) : "";
  const limit = Math.max(1, Math.min(200, options.maxMatches ?? 80));
  const matches: Array<{ path: string; line: number; text: string }> = [];
  for (const filePath of Object.keys(state.files).sort()) {
    if (pathFilter && !filePath.startsWith(pathFilter)) continue;
    const lines = state.files[filePath].split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      if (matcher.test(lines[index])) {
        matches.push({ path: filePath, line: index + 1, text: lines[index].trim().slice(0, 240) });
        if (matches.length >= limit) return { ok: true, matches };
      }
    }
  }
  return { ok: true, matches };
}

function assertClientPath(rawPath: string): string {
  const filePath = normalizeProjectPath(rawPath);
  if (!filePath || !isClientPath(filePath)) {
    throw new Error(
      "Invalid path. Use a relative client path such as app/src/App.jsx (older layouts: app/frontend/src/App.jsx or src/App.jsx); server/, app/server/ and .atoms/ are generated by the platform and cannot be edited.",
    );
  }
  if (isGeneratedApiWrapperPath(filePath)) {
    throw new Error(
      `${filePath} is generated by the platform (one request function per registered API route) and is read-only. Import its functions instead of editing it.`,
    );
  }
  return filePath;
}

export async function writeWorkspaceFile(
  projectId: string,
  rawPath: string,
  content: string,
): Promise<{ ok: true; path: string; bytes: number } | { ok: false; error: string }> {
  try {
    const state = await getWorkspace(projectId);
    const filePath = assertClientPath(rawPath);
    if (typeof content !== "string") return { ok: false, error: "content must be a string." };
    if (content.length > 120_000) return { ok: false, error: "File is too large (max 120k characters)." };
    state.files[filePath] = content;
    state.dirty = true;
    return { ok: true, path: filePath, bytes: Buffer.byteLength(content, "utf8") };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function editWorkspaceFile(
  projectId: string,
  input: { path: string; old_string: string; new_string: string; replace_all?: boolean },
): Promise<
  | { ok: true; path: string; replacements: number; bytes: number }
  | { ok: false; error: string }
> {
  try {
    const state = await getWorkspace(projectId);
    const filePath = assertClientPath(input.path);
    const content = state.files[filePath];
    if (content === undefined) {
      return { ok: false, error: `File not found: ${filePath}. Use list_files to see workspace files.` };
    }
    if (!input.old_string) return { ok: false, error: "old_string must not be empty." };
    if (input.old_string === input.new_string) {
      return { ok: false, error: "old_string and new_string are identical; no change needed." };
    }
    const occurrences = content.split(input.old_string).length - 1;
    if (occurrences === 0) {
      return {
        ok: false,
        error: `${filePath}: old_string was not found. It must match the file character-for-character, including indentation and whitespace. Read the file again and retry.`,
      };
    }
    if (occurrences > 1 && !input.replace_all) {
      return {
        ok: false,
        error: `${filePath}: old_string matched ${occurrences} times. Include more surrounding context so it matches exactly once, or pass replace_all: true.`,
      };
    }
    const next = input.replace_all
      ? content.split(input.old_string).join(input.new_string)
      : content.replace(input.old_string, input.new_string);
    state.files[filePath] = next;
    state.dirty = true;
    return {
      ok: true,
      path: filePath,
      replacements: input.replace_all ? occurrences : 1,
      bytes: Buffer.byteLength(next, "utf8"),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function deleteWorkspaceFile(
  projectId: string,
  rawPath: string,
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  try {
    const state = await getWorkspace(projectId);
    const filePath = assertClientPath(rawPath);
    if (state.files[filePath] === undefined) {
      return { ok: false, error: `File not found: ${filePath}.` };
    }
    delete state.files[filePath];
    state.dirty = true;
    return { ok: true, path: filePath };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function currentProjectAndBuild(projectId: string) {
  const state = await getWorkspace(projectId);
  const project = await getProject(projectId);
  if (!project) return { ok: false as const, errors: ["Project not found"] };
  // A project with no committed version yet must ship project unit tests before
  // its first commit. Older projects keep working; their tests run when present.
  const current = await getCurrentVersion(projectId);
  const built = await validateAndBuildProject(state.files, {
    schema: project.schemaSnapshot,
    requireTests: !current,
  });
  return { ok: true as const, state, project, built };
}

export async function checkWorkspace(projectId: string): Promise<
  | { ok: true; bytes: number; fileCount: number; errors: [] }
  | { ok: false; errors: string[] }
> {
  const result = await currentProjectAndBuild(projectId);
  if (!result.ok) return { ok: false, errors: result.errors };
  if (!result.built.ok) return { ok: false, errors: result.built.errors };
  return {
    ok: true,
    bytes: result.built.bytes,
    fileCount: Object.keys(result.built.files).length,
    errors: [],
  };
}

export async function commitWorkspace(input: {
  projectId: string;
  runId: string;
  summary: string;
}): Promise<
  | { ok: true; version: Version; fileCount: number; bytes: number }
  | { ok: false; errors: string[] }
> {
  const result = await currentProjectAndBuild(input.projectId);
  if (!result.ok) return { ok: false, errors: result.errors };
  const { state, project, built } = result;
  if (!built.ok) return { ok: false, errors: built.errors };

  // Do not create a duplicate version when nothing changed.
  const current = await getCurrentVersion(input.projectId);
  const currentClient = clientFiles(current?.files);
  if (JSON.stringify(currentClient) === JSON.stringify(built.files)) {
    return {
      ok: false,
      errors: [
        "No file changes since the current version. Edit the workspace before calling commit_version (or use check_app to verify).",
      ],
    };
  }

  // Refresh schema snapshot in case commit_schema changed it during this run.
  const freshProject = (await getProject(input.projectId)) ?? project;
  const layout = layoutForFiles(built.files);
  const contract = buildServerContractFiles({
    project: freshProject,
    schema: freshProject.schemaSnapshot,
    layout,
  });
  const allFiles = { ...built.files, ...contract };
  const version = await createVersion({
    projectId: input.projectId,
    runId: input.runId,
    html: built.html,
    files: allFiles,
    summary: input.summary,
  });
  state.baseVersionId = version.id;
  state.files = built.files;
  state.dirty = false;
  return {
    ok: true,
    version,
    fileCount: Object.keys(allFiles).length,
    bytes: built.bytes,
  };
}

/** Current committed app format, for tool responses and UI. */
export async function currentAppFormat(projectId: string): Promise<"react-project" | "single-html" | "none"> {
  const state = await getProjectState(projectId);
  const current = state?.versions.find((version) => version.id === state.project.currentVersionId);
  if (!current) return "none";
  return current.files && Object.keys(current.files).length ? "react-project" : "single-html";
}
