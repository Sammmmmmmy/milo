import { setPublishedVersion } from "@/lib/repo";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[id]/publish">,
) {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { versionId?: string };
    const project = await setPublishedVersion(
      id,
      typeof body.versionId === "string" ? body.versionId : undefined,
    );
    return Response.json({ project });
  } catch (error) {
    console.error("[api/publish] failed", error);
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to publish" },
      { status: 400 },
    );
  }
}
