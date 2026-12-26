import { rollbackProject } from "@/lib/repo";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[id]/rollback">,
) {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { versionId?: string };
    if (typeof body.versionId !== "string" || !body.versionId) {
      return Response.json({ error: "versionId is required" }, { status: 400 });
    }
    const project = await rollbackProject(id, body.versionId);
    return Response.json({ project });
  } catch (error) {
    console.error("[api/rollback] failed", error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to roll back" },
      { status: 400 },
    );
  }
}
