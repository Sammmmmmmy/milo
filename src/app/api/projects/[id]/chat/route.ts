import { executeAgentRun } from "@/lib/agent/runtime";
import { createEventSink } from "@/lib/agent/event-sink";
import { createRunForUserMessage, getProject } from "@/lib/repo";
import { resetWorkspace } from "@/lib/workspace";
import type { MessageImage } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[id]/chat">,
) {
  const { id } = await context.params;
  let body: { message?: unknown; language?: unknown; images?: unknown };
  try {
    body = (await request.json()) as {
      message?: unknown;
      language?: unknown;
      images?: unknown;
    };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const language = body.language === "zh" ? "zh" : "en";
  const rawImages = Array.isArray(body.images) ? body.images : [];
  if (rawImages.length > 4) {
    return Response.json({ error: "At most 4 images per message" }, { status: 400 });
  }
  const images: MessageImage[] = [];
  let totalImageChars = 0;
  for (const raw of rawImages) {
    if (!raw || typeof raw !== "object") {
      return Response.json({ error: "Invalid image attachment" }, { status: 400 });
    }
    const candidate = raw as Record<string, unknown>;
    const dataUrl = typeof candidate.dataUrl === "string" ? candidate.dataUrl : "";
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      return Response.json(
        { error: "Unsupported image. Use PNG, JPG, WebP or GIF." },
        { status: 400 },
      );
    }
    if (dataUrl.length > 2_500_000) {
      return Response.json({ error: "Image is too large" }, { status: 400 });
    }
    totalImageChars += dataUrl.length;
    const mime = match[1] === "image/jpg" ? "image/jpeg" : match[1];
    images.push({
      dataUrl,
      mime,
      name:
        typeof candidate.name === "string" && candidate.name.trim()
          ? candidate.name.trim().slice(0, 160)
          : `image-${images.length + 1}`,
    });
  }
  if (totalImageChars > 6_000_000) {
    return Response.json({ error: "Attached images are too large in total" }, { status: 400 });
  }
  if (!message && !images.length) {
    return Response.json({ error: "Message or image is required" }, { status: 400 });
  }
  if (message.length > 20_000) {
    return Response.json({ error: "Message is too long" }, { status: 400 });
  }

  try {
    const project = await getProject(id);
    if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

    const { runId } = await createRunForUserMessage(id, message, images);
    // Every user turn starts from the committed version; uncommitted workspace edits
    // from a previous run are intentionally discarded.
    resetWorkspace(id);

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
