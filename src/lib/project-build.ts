import { build, transform } from "esbuild";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateSourceCode } from "./app-validation";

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

function isAllowedImport(specifier: string, file: string): boolean {
  if (specifier.startsWith("./") || specifier.startsWith("../")) return true;
  if (CONFIG_FILE_PATTERN.test(file) && CONFIG_IMPORTS.has(specifier)) return true;
  return ALLOWED_BARE_IMPORTS.has(specifier);
}

function checkImports(file: string, code: string): string[] {
  return importSpecifiers(code)
    .filter((specifier) => !isAllowedImport(specifier, file))
    .map(
      (specifier) =>
        `${file}: import "${specifier}" is not available. Only react / react-dom and local relative modules can be imported at runtime; remove extra packages.`,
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

function checkIndexHtml(html: string): string[] {
  const errors: string[] = [];
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) {
    errors.push("index.html must be a complete document with <html> and </html>.");
  }
  if (!/<div[^>]*\bid=["']root["'][^>]*>/i.test(html)) {
    errors.push('index.html must contain a root mount point: <div id="root"></div>.');
  }
  if (/http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(html)) {
    errors.push("Do not include your own CSP meta tag; the host injects it.");
  }
  if (/<(?:script|link|img|iframe|video|audio|source|embed|object)\b[^>]*(?:src|href|data|poster)=["'](?:https?:)?\/\//i.test(html)) {
    errors.push("index.html must not load external scripts, styles, fonts, images or media.");
  }
  if (/<script\b(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(html)) {
    errors.push("Do not put app logic in inline scripts inside index.html; put React code in src/ and import it from the entry file.");
  }
  if (/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["'](?:https?:)?\/\//i.test(html)) {
    errors.push("External stylesheets are not allowed in index.html.");
  }
  return errors;
}

function detectEntry(indexHtml: string, files: ProjectFiles): string {
  const match = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i.exec(indexHtml);
  if (match) {
    const candidate = normalizePath(match[1].split("?")[0]);
    if (candidate && files[candidate]) return candidate;
  }
  for (const candidate of ["src/main.jsx", "src/main.tsx", "src/index.jsx", "src/index.tsx"]) {
    if (files[candidate]) return candidate;
  }
  return "src/main.jsx";
}

export async function validateAndBuildProject(filesInput: ProjectFiles): Promise<ProjectBuildResult> {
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

  if (!files["package.json"]) errors.push("Missing package.json: declare react and react-dom.");
  if (!files["index.html"]) errors.push("Missing index.html: Vite-style HTML entry with <div id=\"root\"></div>.");
  if (!files["src/styles.css"] && !paths.some((file) => file.endsWith(".css"))) {
    errors.push("Add a stylesheet (for example src/styles.css) and import it from src/main.jsx.");
  }

  let entry = "src/main.jsx";
  let indexHtml = "";
  if (files["index.html"]) {
    indexHtml = files["index.html"];
    errors.push(...checkIndexHtml(indexHtml));
    entry = detectEntry(indexHtml, files);
  }
  if (!files[entry]) {
    errors.push(`Missing React entry file "${entry}" (expected src/main.jsx or src/main.tsx).`);
  }

  const jsxFiles = paths.filter((file) => /\.(jsx|tsx)$/.test(file) && file !== entry);
  if (jsxFiles.length === 0) {
    errors.push("A React project needs more than one source file: split the UI into components (for example src/App.jsx).");
  }

  if (files["package.json"]) {
    try {
      const pkg = JSON.parse(files["package.json"]) as {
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
  for (const file of paths) {
    const content = files[file];
    const extension = path.extname(file).toLowerCase();
    if (file.endsWith(".css")) {
      errors.push(...checkCss(file, content));
      continue;
    }
    if (!SOURCE_EXTENSIONS.has(extension)) continue;
    if (
      file !== "src/lib/api.js" &&
      (/Molecule\s*\.\s*(?:db|api)\b/.test(content) ||
        /from\s+["'][^"']*lib\/api(?:\.js)?["']/.test(content))
    ) {
      usesPersistence = true;
    }
    errors.push(...checkImports(file, content));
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
      errors.push(`${file}: could not compile source: ${message}`);
      continue;
    }
    errors.push(...validateSourceCode(transformed, file, "module"));
  }

  if (!usesPersistence) {
    errors.push("The app must persist data through the generated request functions in src/lib/api.js (e.g. list_films) or the injected SDK (window.Molecule.api / window.Molecule.db); no source file references either.");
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
      entryPoints: [path.join(workDir, entry)],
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

    // Also inline local stylesheet links referenced from index.html (if the project
    // uses <link rel="stylesheet" href="/src/styles.css"> instead of importing CSS in JS).
    const linkedCss: string[] = [];
    for (const match of indexHtml.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
      const cssPath = normalizePath(match[1].split("?")[0]);
      if (files[cssPath]) linkedCss.push(files[cssPath]);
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
    return { ok: true, html, files, entry, bytes: html.length };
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
