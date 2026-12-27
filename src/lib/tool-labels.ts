const TOOL_LABEL_KEYS: Record<string, string> = {
  read_project_state: "Read project state",
  read_artifact: "Read artifact",
  read_current_app: "Read current app",
  write_app: "Write app",
  commit_schema: "Commit schema",
  save_artifact: "Save artifact",
  spawn_worker: "Create worker",
  query_app_data: "Query app data",
};

export function toolLabelKey(toolName: string): string {
  return TOOL_LABEL_KEYS[toolName] ?? toolName;
}
