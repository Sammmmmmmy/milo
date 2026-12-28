import { parse as parseHtml } from "parse5";
import { parse as parseJs } from "acorn";
import * as walk from "acorn-walk";
import type { SchemaSnapshot } from "./types";

const FORBIDDEN_IDENTIFIERS = new Set([
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "importScripts",
  "eval",
  "Function",
  "require",
  "process",
]);

const EXTERNAL_RESOURCE_TAGS = new Set([
  "script",
  "link",
  "img",
  "iframe",
  "video",
  "audio",
  "source",
  "embed",
  "object",
]);

type HtmlNode = {
  nodeName?: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: HtmlNode[];
  content?: HtmlNode;
};

function walkHtml(node: HtmlNode | undefined, visit: (node: HtmlNode) => void): void {
  if (!node) return;
  visit(node);
  for (const child of node.childNodes ?? []) walkHtml(child, visit);
  if (node.content) walkHtml(node.content, visit);
}

function attr(node: HtmlNode, name: string): string | null {
  if (node.attrs) {
    const found = node.attrs.find((candidate) => candidate.name.toLowerCase() === name);
    if (found) return found.value;
  }
  if (node.tagName) {
    const found = node.attrs?.find((candidate) => candidate.name.toLowerCase() === name);
    if (found) return found.value;
  }
  return null;
}

function textContent(node: HtmlNode): string {
  let text = "";
  for (const child of node.childNodes ?? []) {
    if (child.nodeName === "#text") {
      const value = (child as unknown as { value?: string }).value;
      if (typeof value === "string") text += value;
    } else {
      text += textContent(child);
    }
  }
  return text;
}

function isExternalUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^(https?:)?\/\//i.test(trimmed);
}

function checkScriptAst(
  scriptIndex: number,
  code: string,
  sourceType: "script" | "module",
  label = `Inline script #${scriptIndex + 1}`,
): string[] {
  const errors: string[] = [];
  let ast: unknown;
  try {
    ast = parseJs(code, {
      ecmaVersion: "latest",
      sourceType,
      allowHashBang: true,
    });
  } catch (error) {
    errors.push(
      `${label} has a JavaScript syntax error: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return errors;
  }

  try {
    walk.full(ast as never, (node: unknown) => {
      const current = node as {
        type?: string;
        name?: string;
        property?: { name?: string; value?: unknown };
        object?: { name?: string };
        callee?: { type?: string; name?: string };
      };
      if (current.type === "Identifier" && current.name && FORBIDDEN_IDENTIFIERS.has(current.name)) {
        errors.push(
          `${label} uses forbidden API "${current.name}". Use window.Molecule.db instead of direct network/storage APIs.`,
        );
      }
      if (current.type === "NewExpression" && current.callee?.type === "Identifier" && current.callee.name === "Function") {
        errors.push(`${label} uses new Function, which is not allowed.`);
      }
      if (current.type === "ImportExpression") {
        errors.push(`${label} uses dynamic import(), which is not allowed.`);
      }
      if (current.type === "MemberExpression") {
        const objectName = current.object?.name;
        const propertyName =
          current.property?.name ??
          (typeof current.property?.value === "string" ? current.property.value : undefined);
        if (propertyName && FORBIDDEN_IDENTIFIERS.has(propertyName)) {
          errors.push(
            `${label} accesses forbidden API "${propertyName}". Use window.Molecule.db instead.`,
          );
        }
        if (
          (objectName === "window" || objectName === "globalThis") &&
          (propertyName === "parent" || propertyName === "top" || propertyName === "open")
        ) {
          errors.push(`${label} accesses window.${propertyName}, which is not allowed in the sandbox.`);
        }
        if (objectName === "document" && propertyName === "cookie") {
          errors.push(`${label} accesses document.cookie, which is not allowed.`);
        }
        if (objectName === "navigator" && propertyName === "sendBeacon") {
          errors.push(`${label} accesses navigator.sendBeacon, which is not allowed.`);
        }
        // Note: do NOT flag bare identifiers named "top"/"parent" — local
        // variables such as `const top = rows[0]` or `topScore` are common.
        // Access to the parent frame is covered by window.parent / window.top
        // (and globalThis.parent / globalThis.top) above.
      }
    });
  } catch (error) {
    errors.push(
      `${label} could not be analyzed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  return errors;
}

/** Validate a JS/TS source file (or transformed module) with the same sandbox AST rules. */
export function validateSourceCode(
  code: string,
  label: string,
  sourceType: "script" | "module" = "module",
): string[] {
  return checkScriptAst(0, code, sourceType, label);
}

export function validateAppHtml(
  html: string,
  _schema: SchemaSnapshot,
): string[] {
  const errors: string[] = [];

  if (typeof html !== "string") return ["html must be a string"];
  if (html.length < 500) errors.push("HTML is too short; build the full app.");
  if (html.length > 200_000) errors.push("HTML is too large (max 200k characters).");
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) {
    errors.push("HTML must be a complete document with <html> and </html>.");
  }
  if (!/<script[\s>]/i.test(html)) errors.push("The app needs an inline <script> for interactivity.");
  if (!/Molecule\s*\.\s*db/.test(html)) {
    errors.push("Use the injected persistence API: window.Molecule.db.");
  }
  if (/http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(html)) {
    errors.push("Do not include your own CSP meta tag; the host injects one.");
  }

  let document: HtmlNode;
  try {
    document = parseHtml(html) as unknown as HtmlNode;
  } catch (error) {
    errors.push(`HTML parse failed: ${error instanceof Error ? error.message : String(error)}`);
    return errors;
  }

  const scripts: Array<{ code: string; type: string; index: number }> = [];
  let scriptIndex = 0;

  walkHtml(document, (node) => {
    const tag = (node.tagName || node.nodeName || "").toLowerCase();
    if (!tag || tag.startsWith("#")) return;

    if (tag === "script") {
      const src = attr(node, "src");
      if (src) errors.push(`External script is not allowed: ${src}`);
      const type = (attr(node, "type") || "").toLowerCase();
      const code = textContent(node);
      if (!src && code.trim()) {
        scripts.push({ code, type, index: scriptIndex++ });
      }
    } else if (tag === "style") {
      const css = textContent(node);
      if (/@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i.test(css)) {
        errors.push("External CSS @import is not allowed.");
      }
      if (/url\(\s*["']?\s*(?:https?:)?\/\//i.test(css)) {
        errors.push("External CSS url() resources are not allowed.");
      }
    }

    if (EXTERNAL_RESOURCE_TAGS.has(tag)) {
      for (const attributeName of ["src", "href", "data", "poster"]) {
        const value = attr(node, attributeName);
        if (value && isExternalUrl(value)) {
          errors.push(`External resource is not allowed: <${tag} ${attributeName}="${value}">`);
        }
      }
    }

    if (tag === "form") {
      const action = attr(node, "action");
      if (action && isExternalUrl(action)) {
        errors.push(`External form action is not allowed: ${action}`);
      }
    }
  });

  for (const script of scripts) {
    const type = script.type;
    const isJs =
      !type ||
      type === "text/javascript" ||
      type === "application/javascript" ||
      type === "module" ||
      type === "text/ecmascript" ||
      type === "application/ecmascript";
    if (!isJs) continue;
    const sourceType = type === "module" ? "module" : "script";
    errors.push(...checkScriptAst(script.index, script.code, sourceType));
  }

  return Array.from(new Set(errors));
}
