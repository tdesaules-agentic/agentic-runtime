// Deterministic provider: exercise Pi's real tool registry without credentials.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { existsSync } from "node:fs";

const file = "/tmp/guest-only/a file.txt";
const calls = [
  ["bash", { command: 'test -z "$CONTAINER_MARKER" && git init -q && git status --short && uname -r' }],
  ["write", { path: file, content: "original" }],
  ["edit", { path: file, edits: [{ oldText: "original", newText: "updated" }] }],
  ["read", { path: file }],
  ["ls", { path: "/tmp/guest-only" }],
  ["find", { pattern: "*.txt", path: "/tmp/guest-only" }],
  ["grep", { pattern: "updated", path: file }],
  ["write", { path: "shared.txt", content: "shared" }],
];

export default function probe(pi) {
  let turn = 0;
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  pi.registerProvider("probe", {
    baseUrl: "http://localhost.invalid", apiKey: "fixture", api: "probe-api",
    models: ["local", "lead", "worker", "child", "chief", "manager", "assigned",
      "architect", "developer", "reviewer", "sol"].map(id => ({
      id, name: id, reasoning: id === "sol", input: ["text"], cost,
      contextWindow: 100000, maxTokens: 1000,
    })),
    streamSimple(model, context) {
      const stream = createAssistantMessageEventStream();
      if (["worker", "child", "architect", "reviewer"].includes(model.id)) {
        const active = pi.getActiveTools();
        if (!active.includes("read") || ["write", "edit", "bash"].some(name => active.includes(name))) {
          throw Error("Read-only agent received unexpected tool permissions");
        }
      }
      const tasks = {
        chief: [["start_coordinator", {
          role: "lead", definition: "orchestrator-lead", workspace: process.env.PROBE_WORKSPACE,
        }]],
        local: calls,
        lead: [["delegate_agent", { definition: "guest-reader", task: "Read the guest marker" }]],
        worker: [["read", { path: file }], ["delegate_agent", {
          definition: "guest-child", task: "Read the guest marker independently",
        }]],
        child: [["read", { path: file }]],
      };
      tasks.manager = [["delegate_work", {
        branch: "feat/20-lab", base: "main", task: "Read the guest marker",
      }]];
      tasks.architect = [["read", { path: file }]];
      tasks.developer = [["write", { path: "proof.txt", content: "updated" }],
        ["read", { path: "proof.txt" }]];
      const failover = existsSync("/tmp/probe-failover");
      tasks.sol = tasks.developer;
      if (failover) tasks.developer = [];
      tasks.reviewer = [["read", { path: "proof.txt" }]];
      if (model.id === "assigned") {
        const reports = context.messages.filter(m => !["toolResult", "assistant"].includes(m.role));
        const specialists = failover ? ["architect", "developer", "sol", "reviewer"]
          : ["architect", "developer", "reviewer"];
        const count = context.messages.filter(m => m.role === "toolResult" && m.toolName === "delegate_agent").length;
        const previous = specialists[count - 1];
        const expected = failover && previous === "developer" ? "RETRY_EXHAUSTED_NO_WRITES"
          : `${previous}_GUEST_READ_OK`;
        const ready = !count || JSON.stringify(reports).includes(expected);
        const next = specialists[count];
        tasks.assigned = [];
        if (!turn) tasks.assigned[turn] = ["read", { path: file }];
        else if (ready && count < specialists.length) tasks.assigned[turn] = ["delegate_agent", {
          ...(next === "sol" ? { definition: "developer", model: "probe/sol", thinking: "high" }
            : { definition: next }),
          task: "Exercise the synthetic worktree",
        }];
      }
      if (model.id === "lead" && pi.getActiveTools().includes("start_coordinator")) {
        const results = context.messages.filter(m => m.role === "toolResult");
        const target = JSON.stringify(results).match(/manager:[0-9a-z]{10}/i)?.[0];
        const step = results.filter(m => ["start_coordinator", "list_staff", "message_staff"].includes(m.toolName)).length;
        tasks.lead[turn] = [
          ["start_coordinator", { role: "manager", checkout: "/workspace/alpha" }],
          ["list_staff", {}],
          ["message_staff", { target, message: "Dispatch the synthetic worktree test" }],
        ][step];
      }
      const call = tasks[model.id][turn++];
      const received = context.messages.some(m => m.role === "toolResult" && m.toolName === "read"
        && m.content.some(c => c.text?.trim() === "updated"));
      const content = call
        ? { type: "toolCall", id: `probe${turn}`, name: call[0], arguments: call[1] }
        : { type: "text", text: failover && model.id === "developer" ? "RETRY_EXHAUSTED_NO_WRITES"
          : received ? `${model.id}_GUEST_READ_OK` : "done" };
      const message = {
        role: "assistant", content: [content], stopReason: call ? "toolUse" : "stop",
        api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
        usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } },
      };
      stream.push({ type: "start", partial: message });
      stream.push({ type: "done", message, reason: message.stopReason });
      stream.end();
      return stream;
    },
  });
}
