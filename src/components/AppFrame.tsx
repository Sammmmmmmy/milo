"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "./LanguageProvider";
import { buildAppDocument } from "@/lib/sdk-script";

type DbBridgeMessage = {
  type?: string;
  id?: string;
  method?: string;
  table?: string;
  args?: unknown[];
};

export default function AppFrame({
  html,
  projectId,
  className = "",
}: {
  html: string;
  projectId: string;
  className?: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { t } = useLanguage();
  const [ready, setReady] = useState(false);
  const [visitorId, setVisitorId] = useState("");
  const srcDoc = useMemo(() => buildAppDocument(html, visitorId), [html, visitorId]);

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
      const data = event.data as DbBridgeMessage | null;
      if (
        !data ||
        data.type !== "molecule:db" ||
        typeof data.id !== "string" ||
        typeof data.method !== "string" ||
        typeof data.table !== "string"
      ) {
        return;
      }
      const target = iframeRef.current?.contentWindow;
      if (!target) return;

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
        const payload = (await response.json()) as {
          ok?: boolean;
          result?: unknown;
          error?: string;
        };
        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || "Data request failed");
        }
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
