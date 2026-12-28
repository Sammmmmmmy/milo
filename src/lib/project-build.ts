import { build, transform } from "esbuild";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateSourceCode } from "./app-validation";
import { checkGameDirections } from "./game-direction-check";
import { checkE2eScenarios } from "./e2e-scenarios";
import { check2048Persistence } from "./persistence-acceptance";
import { isProjectTestFile, runProjectTests } from "./project-tests";
import { smokeTestApp } from "./runtime-smoke";
import {
  frontendRoot,
  isGeneratedApiWrapperPath,
  layoutForFiles,
} from "./project-layout";
import type { SchemaSnapshot } from "./types";

export type ProjectFiles = Record<string, string>;

export type ProjectBuildResult =
  | { ok: true; html: string; files: ProjectFiles; entry: string; bytes: number }
  | { ok: false; errors: string[] };

const ALLOWED_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".css",
  ".html",
  ".json",
  ".md",
  ".svg",
]);

const SOURCE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx"]);

const ALLOWED_BARE_IMPORTS = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
]);

const ALLOWED_DEPENDENCIES = new Set(["react", "react-dom"]);

const CONFIG_FILE_PATTERN = /^vite\.config\.(js|mjs|cjs|ts)$/;

const CONFIG_IMPORTS = new Set(["vite", "@vitejs/plugin-react"]);

const ALLOWED_DEV_DEPENDENCIES = new Set([
  "vite",
  "@vitejs/plugin-react",
  "typescript",
  "@types/react",
  "@types/react-dom",
  "eslint",
  "@eslint/js",
  "eslint-plugin-react-hooks",
  "eslint-plugin-react-refresh",
  "globals",
]);

const MAX_FILES = 30;
const MAX_FILE_CHARS = 120_000;
const MAX_TOTAL_CHARS = 400_000;

function normalizePath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").trim();
}

/** Collect import specifiers from ESM source (static imports, re-exports, dynamic imports). */
function importSpecifiers(code: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bimport\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?[^'"]*?\s+from\s+["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

function isAllowedImport(specifier: string, relFile: string): boolean {
  if (specifier.startsWith("./") || specifier.startsWith("../")) return true;
  if (CONFIG_FILE_PATTERN.test(relFile) && CONFIG_IMPORTS.has(specifier)) return true;
  return ALLOWED_BARE_IMPORTS.has(specifier);
}

function checkImports(fullFile: string, relFile: string, code: string): string[] {
  return importSpecifiers(code)
    .filter((specifier) => !isAllowedImport(specifier, relFile))
    .map(
      (specifier) =>
        `${fullFile}: import "${specifier}" is not available. Only react / react-dom and local relative modules can be imported at runtime; remove extra packages.`,
    );
}

function checkCss(file: string, code: string): string[] {
  const errors: string[] = [];
  if (/@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i.test(code)) {
    errors.push(`${file}: external CSS @import is not allowed.`);
  }
  if (/url\(\s*["']?\s*(?:https?:)?\/\//i.test(code)) {
    errors.push(`${file}: external CSS url() resources are not allowed.`);
  }
  return errors;
}

function checkIndexHtml(html: string, label: string): string[] {
  const errors: string[] = [];
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) {
    errors.push(`${label} must be a complete document with <html> and </html>.`);
  }
  if (!/<div[^>]*\bid=["']root["'][^>]*>/i.test(html)) {
    errors.push(`${label} must contain a root mount point: <div id="root"></div>.`);
  }
  if (/http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(html)) {
    errors.push("Do not include your own CSP meta tag; the host injects it.");
  }
  if (/<(?:script|link|img|iframe|video|audio|source|embed|object)\b[^>]*(?:src|href|data|poster)=["'](?:https?:)?\/\//i.test(html)) {
    errors.push(`${label} must not load external scripts, styles, fonts, images or media.`);
  }
  if (/<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(html)) {
    errors.push("Do not put app logic in inline scripts inside index.html; put React code in src/ and import it from the entry file.");
  }
  if (/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["'](?:https?:)?\/\//i.test(html)) {
    errors.push("External stylesheets are not allowed in index.html.");
  }
  return errors;
}

function detectEntry(indexHtml: string, relFiles: Record<string, string>): string {
  const match = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i.exec(indexHtml);
  if (match) {
    let candidate = normalizePath(match[1].split("?")[0]);
    if (candidate.startsWith("src/")) {
      // Vite serves /src/main.jsx relative to the Vite root.
      const normalized = candidate.replace(/^\/+/, "");
      if (relFiles[normalized]) return normalized;
    }
    for (const prefix of ["", "src/"]) {
      const full = `${prefix}${candidate}`;
      if (relFiles[full]) return full;
    }
    candidate = candidate.replace(/^\/+/, "");
    if (relFiles[candidate]) return candidate;
  }
  for (const candidate of ["src/main.jsx", "src/main.tsx", "src/index.jsx", "src/index.tsx"]) {
    if (relFiles[candidate]) return candidate;
  }
  return "src/main.jsx";
}

export async function validateAndBuildProject(
  filesInput: ProjectFiles,
  options?: { schema?: SchemaSnapshot; requireTests?: boolean },
): Promise<ProjectBuildResult> {
  const errors: string[] = [];
  if (!filesInput || typeof filesInput !== "object" || Array.isArray(filesInput)) {
    return { ok: false, errors: ["files must be an object mapping project paths to file contents."] };
  }

  const files: ProjectFiles = {};
  for (const [rawPath, rawContent] of Object.entries(filesInput)) {
    if (typeof rawContent !== "string") {
      errors.push(`${rawPath}: file content must be a string.`);
      continue;
    }
    const filePath = normalizePath(rawPath);
    if (!filePath || filePath.includes("..") || filePath.startsWith("/") || filePath.startsWith("node_modules/")) {
      errors.push(`${rawPath}: invalid project path.`);
      continue;
    }
    if (filePath.startsWith("app/server/") || filePath.startsWith("server/") || filePath.startsWith(".atoms/")) {
      errors.push(`${filePath}: server/ contract, .atoms/ and other generated platform paths cannot be submitted as app source; the platform generates them.`);
      continue;
    }
    if (!/^[A-Za-z0-9._\-/]+$/.test(filePath)) {
      errors.push(`${rawPath}: path may only contain letters, digits, ".", "_", "-" and "/".`);
      continue;
    }
    const extension = path.extname(filePath).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      errors.push(`${rawPath}: unsupported file type "${extension || "(none)"}".`);
      continue;
    }
    if (rawContent.length > MAX_FILE_CHARS) {
      errors.push(`${filePath}: file is too large (max ${MAX_FILE_CHARS} characters).`);
      continue;
    }
    files[filePath] = rawContent;
  }

  const paths = Object.keys(files);
  if (paths.length > MAX_FILES) errors.push(`Too many files (${paths.length}); keep the project under ${MAX_FILES} files.`);
  const totalChars = paths.reduce((sum, file) => sum + files[file].length, 0);
  if (totalChars > MAX_TOTAL_CHARS) errors.push(`Project is too large (${totalChars} chars); max ${MAX_TOTAL_CHARS}.`);

  const layout = layoutForFiles(files);
  const root = frontendRoot(layout);
  const relFiles: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    if (root === "" || file.startsWith(root)) relFiles[file.slice(root.length)] = content;
  }
  const rootLabel = root || "";
  const rootPath = (rel: string) => `${rootLabel}${rel}`;

  if (!relFiles["package.json"]) {
    errors.push(`Missing ${rootPath("package.json")}: declare react and react-dom (and vite/@vitejs/plugin-react in devDependencies).`);
  }
  if (!relFiles["index.html"]) {
    errors.push(`Missing ${rootPath("index.html")}: Vite-style HTML entry with <div id="root"></div>.`);
  }
  if (!paths.some((file) => file.endsWith(".css") && (root === "" || file.startsWith(`${root}src/`)))) {
    errors.push(`Add a stylesheet (for example ${rootPath("src/styles.css")}) and import it from src/main.jsx.`);
  }

  let entry = "src/main.jsx";
  let indexHtml = "";
  if (relFiles["index.html"]) {
    indexHtml = relFiles["index.html"];
    errors.push(...checkIndexHtml(indexHtml, rootPath("index.html")));
    entry = detectEntry(indexHtml, relFiles);
  }
  const entryPath = rootPath(entry);
  if (!relFiles[entry]) {
    errors.push(`Missing React entry file "${entryPath}" (expected ${rootPath("src/main.jsx")} or main.tsx).`);
  }

  const jsxFiles = Object.keys(relFiles).filter(
    (file) => /^src\/.+\.(jsx|tsx)$/.test(file) && file !== entry,
  );
  if (jsxFiles.length === 0) {
    errors.push(`A React project needs more than one source file: split the UI into components (for example ${rootPath("src/components/Header.jsx")}).`);
  }

  if (relFiles["package.json"]) {
    try {
      const pkg = JSON.parse(relFiles["package.json"]) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = pkg.dependencies ?? {};
      const devDeps = pkg.devDependencies ?? {};
      if (!deps.react || !deps["react-dom"]) {
        errors.push('package.json must declare "react" and "react-dom" in dependencies.');
      }
      for (const name of Object.keys(deps)) {
        if (!ALLOWED_DEPENDENCIES.has(name) && !CONFIG_IMPORTS.has(name)) {
          errors.push(`package.json dependency "${name}" is not available at runtime; only react and react-dom are installed.`);
        }
      }
      for (const name of Object.keys(devDeps)) {
        if (!ALLOWED_DEV_DEPENDENCIES.has(name)) {
          errors.push(`package.json devDependency "${name}" is not supported by the platform build; remove it.`);
        }
      }
    } catch (error) {
      errors.push(`package.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let usesPersistence = false;
  for (const file of Object.keys(relFiles)) {
    // Unit tests under tests/ are executed by the Node test runner; they are
    // not part of the browser bundle and may import node:test/node:assert.
    if (isProjectTestFile(file)) continue;
    const fullPath = rootPath(file);
    const content = relFiles[file];
    const extension = path.extname(file).toLowerCase();
    if (file.endsWith(".css")) {
      errors.push(...checkCss(fullPath, content));
      continue;
    }
    if (!SOURCE_EXTENSIONS.has(extension)) continue;
    if (!isGeneratedApiWrapperPath(fullPath)) {
      if (
        /Molecule\s*\.\s*(?:db|api)\b/.test(content) ||
        /from\s+["'][^"']*(?:lib\/api|api\/request)(?:\.js)?["']/.test(content)
      ) {
        usesPersistence = true;
      }
    }
    errors.push(...checkImports(fullPath, file, content));
    const loader = extension === ".tsx" ? "tsx" : extension === ".ts" ? "ts" : extension === ".jsx" ? "jsx" : "js";
    let transformed: string;
    try {
      const result = await transform(content, {
        loader,
        format: "esm",
        jsx: "automatic",
        target: "es2020",
        logLevel: "silent",
      });
      transformed = result.code;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${fullPath}: could not compile source: ${message}`);
      continue;
    }
    errors.push(...validateSourceCode(transformed, fullPath, "module"));
  }

  if (!usesPersistence) {
    errors.push(
      `The app must persist data through the generated request functions in ${rootPath("src/api/request.js")} (legacy: ${rootPath("src/lib/api.js")}; e.g. list_films) or the injected SDK (window.Molecule.api / window.Molecule.db); no app source file references them.`,
    );
  }

  if (errors.length) return { ok: false, errors: Array.from(new Set(errors)) };

  // Build the project in an isolated temp directory with the platform's React.
  let workDir = "";
  try {
    workDir = await mkdtemp(path.join(tmpdir(), "milo-react-"));
    for (const file of paths) {
      const target = path.join(workDir, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, files[file], "utf8");
    }

    const result = await build({
      entryPoints: [path.join(workDir, entryPath)],
      bundle: true,
      write: false,
      outdir: path.join(workDir, "__build"),
      format: "iife",
      platform: "browser",
      target: ["es2020"],
      jsx: "automatic",
      minify: true,
      loader: {
        ".js": "jsx",
        ".jsx": "jsx",
        ".ts": "ts",
        ".tsx": "tsx",
        ".css": "css",
        ".json": "json",
        ".svg": "dataurl",
      },
      nodePaths: [path.join(process.cwd(), "node_modules")],
      absWorkingDir: process.cwd(),
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
    });

    const outputFiles = result.outputFiles ?? [];
    const jsFiles = outputFiles.filter((file) => file.path.endsWith(".js"));
    const cssFiles = outputFiles.filter((file) => file.path.endsWith(".css"));
    const bundledJs = jsFiles.map((file) => file.text).join("\n");
    if (!bundledJs) return { ok: false, errors: ["Project build produced no JavaScript output."] };
    let bundledCss = cssFiles.map((file) => file.text).join("\n");

    const linkedCss: string[] = [];
    for (const match of indexHtml.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
      const cssPath = normalizePath(match[1].split("?")[0]);
      const candidate = cssPath.startsWith("src/") || relFiles[cssPath] ? cssPath : `src/${cssPath}`;
      if (relFiles[candidate]) linkedCss.push(relFiles[candidate]);
    }
    if (linkedCss.length) bundledCss = [bundledCss, ...linkedCss].filter(Boolean).join("\n");

    let html = indexHtml
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi, "");
    const styleTag = bundledCss
      ? `<style>${bundledCss.replace(/<\/style/gi, "<\\/style")}</style>`
      : "";
    const scriptTag = `<script>${bundledJs.replace(/<\/script/gi, "<\\/script")}</script>`;
    if (styleTag) {
      html = /<\/head>/i.test(html)
        ? html.replace(/<\/head>/i, `${styleTag}</head>`)
        : `${styleTag}${html}`;
    }
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${scriptTag}</body>`);
    } else {
      html = `${html}${scriptTag}`;
    }
    if (html.length > 600_000) {
      return { ok: false, errors: [`Built app is too large (${html.length} chars); simplify the project.`] };
    }
    // 1) Generated project unit tests (visible in the project, run in a child
    // process). Failing tests block check/commit.
    const testErrors = await runProjectTests(workDir, relFiles, rootLabel, {
      requireTests: options?.requireTests,
    });
    if (testErrors.length) return { ok: false, errors: testErrors };

    // 2) Independent acceptance fixture: for 2048-style projects, verify arrow
    // direction semantics on a fixed single-tile board using the exported pure
    // movement function (right must move right; down must move down).
    const directionErrors = await checkGameDirections(workDir, relFiles, rootLabel);
    if (directionErrors.length) return { ok: false, errors: directionErrors };

    // 2b) Independent persistence acceptance for 2048 best-score apps:
    // simulated network latency + rapid input + simulated refresh, asserting a
    // single score row, UI == persisted max, and no regression on refresh.
    if (options?.schema) {
      const persistenceErrors = await check2048Persistence(html, options.schema, Object.values(relFiles).join("\n"));
      if (persistenceErrors.length) return { ok: false, errors: persistenceErrors };
    }

    // 2c) QA E2E scenarios (generic JSON steps under tests/e2e/qa-*.json):
    // executed against the built app with the mock SDK and simulated refresh.
    if (options?.schema) {
      const scenarioErrors = await checkE2eScenarios(html, options.schema, relFiles);
      if (scenarioErrors.length) return { ok: false, errors: scenarioErrors };
    }

    // 3) Runtime smoke test: mount in a headless DOM with a mock SDK and exercise
    // keyboard + safe button interactions. Catches runtime crashes that esbuild
    // cannot (for example, a game crashing on the first arrow-key press).
    if (options?.schema) {
      const smoke = await smokeTestApp(html, options.schema);
      if (!smoke.ok) {
        return {
          ok: false,
          errors: [
            ...smoke.errors,
            "Fix the runtime error above, then run check_app again before commit_version. The runtime smoke test mounts the app, presses arrow keys and clicks safe buttons with a mock data SDK.",
          ],
        };
      }
    }
    return { ok: true, html, files, entry: entryPath, bytes: html.length };
  } catch (error) {
    const buildError = error as { errors?: Array<{ text?: string; location?: { file?: string; line?: number } | null }>; message?: string };
    if (Array.isArray(buildError.errors) && buildError.errors.length) {
      return {
        ok: false,
        errors: buildError.errors.map((item) => {
          const location = item.location?.file
            ? ` (${path.relative(workDir, item.location.file)}${item.location.line ? `:${item.location.line}` : ""})`
            : "";
          return `Project build failed${location}: ${item.text ?? "unknown error"}`;
        }),
      };
    }
    return { ok: false, errors: [`Project build failed: ${buildError.message ?? String(error)}`] };
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
