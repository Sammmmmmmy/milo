import assert from "node:assert/strict";
import {
  CAPABILITY_TOOLS,
  LEAD_TOOL_NAMES,
  TOOL_REGISTRY,
  WORKER_TOOL_NAMES,
  isWorkerToolName,
  toolsForCapabilities,
} from "../src/lib/agent/tool-registry";

const read = toolsForCapabilities(["read"]);
assert.deepEqual(read, ["read_project_state", "read_artifact", "read_current_app"]);

const readApp = toolsForCapabilities(["read", "app"]);
assert.deepEqual(readApp, [
  "read_project_state",
  "read_artifact",
  "read_current_app",
  "write_app",
]);

const all = toolsForCapabilities(["data", "app", "schema", "artifact", "read"]);
assert.deepEqual(all, [...WORKER_TOOL_NAMES]);
assert.equal(all.length, 7);
assert.ok(!all.includes("spawn_worker" as never), "workers must never receive spawn_worker");
assert.equal(toolsForCapabilities(["read", "read"]).length, read.length, "no duplicate tools");
assert.equal(toolsForCapabilities([]).length, 0, "empty capabilities grant no tools");

for (const capability of Object.keys(CAPABILITY_TOOLS) as Array<keyof typeof CAPABILITY_TOOLS>) {
  for (const name of CAPABILITY_TOOLS[capability]) {
    assert.equal(TOOL_REGISTRY[name].capability, capability, `${name} must belong to ${capability}`);
  }
}

assert.deepEqual([...LEAD_TOOL_NAMES], [
  "read_project_state",
  "read_artifact",
  "read_current_app",
  "save_artifact",
  "commit_schema",
  "write_app",
  "query_app_data",
  "spawn_worker",
]);
assert.ok(LEAD_TOOL_NAMES.includes("query_app_data"), "Milo has read-only data access");
assert.ok(LEAD_TOOL_NAMES.includes("save_artifact"), "Milo can write artifacts for workers");
assert.ok(!(LEAD_TOOL_NAMES as readonly string[]).includes("not_a_real_tool"));
assert.equal(new Set(LEAD_TOOL_NAMES).size, LEAD_TOOL_NAMES.length, "no duplicate lead tools");
for (const name of LEAD_TOOL_NAMES) {
  assert.ok(name in TOOL_REGISTRY, `${name} must exist in the registry`);
}

assert.equal(isWorkerToolName("write_app"), true);
assert.equal(isWorkerToolName("spawn_worker"), false);
assert.equal(WORKER_TOOL_NAMES.length, 7);
assert.equal(LEAD_TOOL_NAMES.length, 8);
assert.equal(Object.keys(TOOL_REGISTRY).length, 8);

console.log("tool allowlist checks passed:", {
  workerTools: WORKER_TOOL_NAMES.length,
  leadTools: LEAD_TOOL_NAMES.length,
  capabilities: Object.fromEntries(
    Object.entries(CAPABILITY_TOOLS).map(([capability, tools]) => [capability, tools.length]),
  ),
});
