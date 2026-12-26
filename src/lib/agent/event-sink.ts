import { insertAgentEvent } from "../repo";
import type { AgentEventInput, AgentEventEmitter } from "./runtime";

export type AgentEventSink = {
  emit: AgentEventEmitter;
  flush: () => Promise<void>;
};

export function createEventSink(input: {
  runId: string;
  projectId: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
}): AgentEventSink {
  const encoder = new TextEncoder();
  let seq = 0;
  let chain: Promise<void> = Promise.resolve();

  const emit: AgentEventEmitter = (event: AgentEventInput) => {
    const sequence = ++seq;
    chain = chain.then(async () => {
      try {
        await insertAgentEvent({
          runId: input.runId,
          projectId: input.projectId,
          taskId: typeof event.taskId === "string" ? event.taskId : null,
          seq: sequence,
          type: event.type,
          payload: event,
        });
      } catch (error) {
        console.error("[event-sink] failed to persist event", event.type, error);
      }
      try {
        input.controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      } catch {
        // The client may have disconnected. Events are still persisted.
      }
    });
    return chain;
  };

  return { emit, flush: () => chain };
}
