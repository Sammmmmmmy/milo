import { getProject, getProjectWorkflow } from "@/lib/repo";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: RouteContext<"/api/projects/[id]/workflow">,
) {
  const { id } = await context.params;
  try {
    const project = await getProject(id);
    if (!project) return Response.json({ error: "Project not found" }, { status: 404 });
    const runs = await getProjectWorkflow(id);
    return Response.json({ runs });
  } catch (error) {
    console.error("[api/workflow] failed to load workflow", error);
    return Response.json({ error: "Failed to load workflow" }, { status: 500 });
  }
}
