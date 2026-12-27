import { dispatchAppApiRequest } from "@/lib/app-api";

export const dynamic = "force-dynamic";

type AppApiRouteContext = {
  params: Promise<{ id: string; path?: string[] }>;
};

async function handle(
  request: Request,
  context: AppApiRouteContext,
  method: string,
): Promise<Response> {
  try {
    const { id, path } = await context.params;
    const segments = Array.isArray(path) ? path : path ? [path] : [];
    const url = new URL(request.url);
    const query: Record<string, string> = {};
    for (const [key, value] of url.searchParams.entries()) query[key] = value;
    let body: unknown = null;
    if (method !== "GET") {
      body = await request.json().catch(() => null);
    }
    const result = await dispatchAppApiRequest({
      projectId: id,
      method,
      segments,
      query,
      body,
    });
    if (!result.ok) {
      return Response.json({ ok: false, error: result.error }, { status: result.status });
    }
    return Response.json({ ok: true, result: result.result }, { status: result.status });
  } catch (error) {
    console.error("[api/apps/api] failed", error);
    return Response.json({ ok: false, error: "App API request failed" }, { status: 500 });
  }
}

export async function GET(
  request: Request,
  context: AppApiRouteContext,
) {
  return handle(request, context, "GET");
}

export async function POST(
  request: Request,
  context: AppApiRouteContext,
) {
  return handle(request, context, "POST");
}

export async function PATCH(
  request: Request,
  context: AppApiRouteContext,
) {
  return handle(request, context, "PATCH");
}

export async function DELETE(
  request: Request,
  context: AppApiRouteContext,
) {
  return handle(request, context, "DELETE");
}
