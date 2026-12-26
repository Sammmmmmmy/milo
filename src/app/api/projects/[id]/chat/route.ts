import { executeAgentRun } from "@/lib/agent/runtime";
import { createEventSink } from "@/lib/agent/event-sink";
import { createRunForUserMessage, getProject } from "@/lib/repo";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[id]/chat">,
) {
  const { id } = await context.params;
  let body: { message?: unknown; language?: unknown };
  try {
    body = (await request.json()) as { message?: unknown; language?: unknown };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const language = body.language === "zh" ? "zh" : "en";
  if (!message) return Response.json({ error: "Message is required" }, { status: 400 });
  if (message.length > 20_000) {
    return Response.json({ error: "Message is too long" }, { status: 400 });
  }

  try {
    const project = await getProject(id);
    if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

    const { runId } = await createRunForUserMessage(id, message);

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const sink = createEventSink({ runId, projectId: id, controller });
        try {
          await executeAgentRun({
            projectId: id,
            runId,
            userMessage: message,
            language,
            emit: sink.emit,
          });
          await sink.flush();
        } catch (error) {
          console.error("[api/chat] agent run failed unexpectedly", error);
          try {
            await sink.emit({
              type: "run_failed",
              runId,
              error: error instanceof Error ? error.message : String(error),
            });
            await sink.flush();
          } catch {
            // ignore
          }
        } finally {
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    console.error("[api/chat] failed to start run", error);
    return Response.json({ error: "Failed to start agent run" }, { status: 500 });
  }
}
