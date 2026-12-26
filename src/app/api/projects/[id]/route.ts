import { getProjectState } from "@/lib/repo";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: RouteContext<"/api/projects/[id]">) {
  try {
    const { id } = await context.params;
    const state = await getProjectState(id);
    if (!state) return Response.json({ error: "Project not found" }, { status: 404 });
    return Response.json(state);
  } catch (error) {
    console.error("[api/projects/id] GET failed", error);
    return Response.json({ error: "Failed to load project" }, { status: 500 });
  }
}
