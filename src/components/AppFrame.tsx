"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "./LanguageProvider";
import { buildAppDocument } from "@/lib/sdk-script";
import type { SchemaSnapshot } from "@/lib/types";

type BridgeMessage = {
  type?: string;
  id?: string;
  method?: string;
  table?: string;
  args?: unknown[];
  path?: string;
  query?: Record<string, unknown>;
  body?: unknown;
};

const API_METHODS = new Set(["GET", "POST", "PATCH", "DELETE"]);

export default function AppFrame({
  html,
  projectId,
  schema,
  className = "",
}: {
  html: string;
  projectId: string;
  schema?: SchemaSnapshot | null;
  className?: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { t } = useLanguage();
  const [ready, setReady] = useState(false);
  const [visitorId, setVisitorId] = useState("");
  const srcDoc = useMemo(() => buildAppDocument(html, visitorId, schema), [html, visitorId, schema]);

  useEffect(() => {
    let id = "";
    try {
      id = window.localStorage.getItem("molecule-visitor-id") || "";
      if (!id) {
        id =
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `visitor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        window.localStorage.setItem("molecule-visitor-id", id);
      }
    } catch {
      id = `visitor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    }
    setVisitorId(id);
    setReady(false);

    const handler = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as BridgeMessage | null;
      if (!data || typeof data.id !== "string" || typeof data.method !== "string") return;
      const target = iframeRef.current?.contentWindow;
      if (!target) return;

      if (data.type === "molecule:db" && typeof data.table === "string") {
        try {
          const response = await fetch(`/api/apps/${projectId}/data`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              method: data.method,
              table: data.table,
              args: Array.isArray(data.args) ? data.args : [],
            }),
          });
          const payload = (await response.json()) as { ok?: boolean; result?: unknown; error?: string };
          if (!response.ok || !payload.ok) throw new Error(payload.error || "Data request failed");
          target.postMessage(
            { type: "molecule:db:result", id: data.id, ok: true, result: payload.result },
            "*",
          );
        } catch (error) {
          target.postMessage(
            {
              type: "molecule:db:result",
              id: data.id,
              ok: false,
              error: error instanceof Error ? error.message : "Data request failed",
            },
            "*",
          );
        }
        return;
      }

      if (data.type === "molecule:api" && typeof data.path === "string") {
        const method = data.method.toUpperCase();
        if (!API_METHODS.has(method)) return;
        try {
          const apiPath = data.path.startsWith("/") ? data.path : `/${data.path}`;
          const url = new URL(`/api/apps/${projectId}/api${apiPath}`, window.location.origin);
          const query = data.query && typeof data.query === "object" ? data.query : {};
          for (const [key, value] of Object.entries(query)) {
            if (value === undefined || value === null) continue;
            url.searchParams.set(
              key,
              typeof value === "object" ? JSON.stringify(value) : String(value),
            );
          }
          const init: RequestInit = {
            method,
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
          };
          if (method !== "GET" && data.body !== undefined && data.body !== null) {
            init.body = JSON.stringify(data.body);
          }
          const response = await fetch(url.toString(), init);
          const payload = (await response.json()) as { ok?: boolean; result?: unknown; error?: string };
          if (!response.ok || !payload.ok) throw new Error(payload.error || "API request failed");
          target.postMessage(
            { type: "molecule:api:result", id: data.id, ok: true, result: payload.result },
            "*",
          );
        } catch (error) {
          target.postMessage(
            {
              type: "molecule:api:result",
              id: data.id,
              ok: false,
              error: error instanceof Error ? error.message : "API request failed",
            },
            "*",
          );
        }
      }
    };

    window.addEventListener("message", handler);
    setReady(true);
    return () => window.removeEventListener("message", handler);
  }, [projectId]);

  if (!ready || !visitorId) {
    return (
      <div className={`flex items-center justify-center bg-white text-sm text-slate-400 ${className}`}>
        {t("Loading app…")}
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      title="Generated app"
      sandbox="allow-scripts allow-forms"
      srcDoc={srcDoc}
      referrerPolicy="no-referrer"
      className={`h-full w-full border-0 bg-white ${className}`}
    />
  );
}
