import { createProject, listProjects } from "@/lib/repo";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const projects = await listProjects();
    return Response.json({ projects });
  } catch (error) {
    console.error("[api/projects] GET failed", error);
    return Response.json({ error: "Failed to list projects" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { name?: string };
    const project = await createProject(typeof body.name === "string" ? body.name : undefined);
    return Response.json({ project }, { status: 201 });
  } catch (error) {
    console.error("[api/projects] POST failed", error);
    return Response.json({ error: "Failed to create project" }, { status: 500 });
  }
}
