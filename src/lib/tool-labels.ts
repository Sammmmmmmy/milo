import { TOOL_REGISTRY, type ToolName } from "./agent/tool-registry";

export function toolLabelKey(toolName: string): string {
  const meta = (TOOL_REGISTRY as Record<string, { label?: string }>)[toolName];
  return meta?.label ?? toolName;
}

export type { ToolName };
