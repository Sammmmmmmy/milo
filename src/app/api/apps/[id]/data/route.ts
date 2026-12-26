import { queryAppData } from "@/lib/data-api";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: RouteContext<"/api/apps/[id]/data">,
) {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      method?: unknown;
      table?: unknown;
      args?: unknown;
    };
    if (typeof body.method !== "string" || typeof body.table !== "string") {
      return Response.json({ ok: false, error: "method and table are required" }, { status: 400 });
    }
    const args = Array.isArray(body.args) ? body.args : [];
    const result = await queryAppData(id, body.method, body.table, args);
    if (!result.ok) {
      return Response.json({ ok: false, error: result.error }, { status: 400 });
    }
    return Response.json({ ok: true, result: result.result });
  } catch (error) {
    console.error("[api/apps/data] failed", error);
    return Response.json({ ok: false, error: "Data request failed" }, { status: 500 });
  }
}
