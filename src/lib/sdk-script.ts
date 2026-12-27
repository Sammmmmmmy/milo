import { buildApiClientScript } from "./app-api-client-spec";
import type { SchemaSnapshot } from "./types";

export const APP_SDK_SCRIPT = `
(function () {
  var pending = new Map();
  var seq = 0;
  var visitorId =
    typeof window.__MOLECULE_VISITOR_ID__ === "string" ? window.__MOLECULE_VISITOR_ID__ : "";

  function settle(message) {
    if (!message || (message.type !== "molecule:db:result" && message.type !== "molecule:api:result")) return;
    var item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.ok) item.resolve(message.result);
    else item.reject(new Error(message.error || "Request failed"));
  }

  window.addEventListener("message", function (event) {
    settle(event.data);
  });

  function request(method, table, args) {
    return new Promise(function (resolve, reject) {
      var id = "molecule-" + String(++seq) + "-" + Math.random().toString(36).slice(2);
      pending.set(id, { resolve: resolve, reject: reject });
      window.parent.postMessage(
        { type: "molecule:db", id: id, method: method, table: table, args: args || [] },
        "*"
      );
    });
  }

  function apiRequest(method, path, options) {
    var options = options || {};
    return new Promise(function (resolve, reject) {
      var id = "molecule-api-" + String(++seq) + "-" + Math.random().toString(36).slice(2);
      pending.set(id, { resolve: resolve, reject: reject });
      window.parent.postMessage(
        {
          type: "molecule:api",
          id: id,
          method: method,
          path: path,
          query: options.query || {},
          body: options.body === undefined ? null : options.body
        },
        "*"
      );
    });
  }

  window.Molecule = {
    visitorId: visitorId,
    db: {
      list: function (table, options) { return request("list", table, [options || {}]); },
      get: function (table, id) { return request("get", table, [id]); },
      insert: function (table, row) { return request("insert", table, [row || {}]); },
      update: function (table, id, patch) { return request("update", table, [id, patch || {}]); },
      delete: function (table, id) { return request("delete", table, [id]); },
      count: function (table, options) { return request("count", table, [options || {}]); },
      increment: function (table, id, column, delta) {
        return request("increment", table, [id, column, delta == null ? 1 : delta]);
      }
    },
    api: __API_CLIENT__
  };
})();
`;

/** Fill the generated per-API client object into the SDK script at runtime. */
export function buildAppSdkScript(schema?: SchemaSnapshot | null): string {
  return APP_SDK_SCRIPT.replace("__API_CLIENT__", buildApiClientScript(schema));
}

const APP_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export function buildAppDocument(
  html: string,
  visitorId = "",
  schema?: SchemaSnapshot | null,
): string {
  const safeVisitorId = JSON.stringify(visitorId).replace(/</g, "\\u003c");
  const injection = `<meta http-equiv="Content-Security-Policy" content="${APP_CSP}"><script>window.__MOLECULE_VISITOR_ID__=${safeVisitorId};</script><script>${buildAppSdkScript(schema)}</script>`;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${injection}</head>`);
  }
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (match) => `${match}${injection}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (match) => `${match}${injection}`);
  }
  return `${injection}${html}`;
}
