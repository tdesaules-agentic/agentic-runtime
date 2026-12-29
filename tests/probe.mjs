// Deterministic provider: exercise Pi's real tool registry without credentials.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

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
    models: ["local", "lead", "worker", "child", "chief"].map(id => ({
      id, name: id, reasoning: false, input: ["text"], cost,
      contextWindow: 100000, maxTokens: 1000,
    })),
    streamSimple(model, context) {
      const stream = createAssistantMessageEventStream();
      if (["worker", "child"].includes(model.id)) {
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
      const call = tasks[model.id][turn++];
      const received = context.messages.some(m => m.role === "toolResult" && m.toolName === "read"
        && m.content.some(c => c.text?.trim() === "updated"));
      const content = call
        ? { type: "toolCall", id: `probe${turn}`, name: call[0], arguments: call[1] }
        : { type: "text", text: received ? "GUEST_READ_OK" : "done" };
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
