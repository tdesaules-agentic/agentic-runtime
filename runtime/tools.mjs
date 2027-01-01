import { request } from "node:http";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { extname, resolve } from "node:path";
import {
  createBashToolDefinition, createEditToolDefinition, createFindToolDefinition,
  createGrepToolDefinition, createLsToolDefinition, createReadToolDefinition,
  createWriteToolDefinition, truncateHead,
} from "@earendil-works/pi-coding-agent";

const toolContext = new AsyncLocalStorage();

// Use the same path on both sides so worktrees keep their relative layout.
// Failure to reach the guest is an error, never a request to execute locally.
async function guest(argv, { cwd = process.cwd(), stdin, signal, onData, timeout } = {}) {
  const signals = [signal, timeout && AbortSignal.timeout(timeout * 1000)].filter(Boolean);
  const response = await new Promise((ok, fail) => {
    const req = request({
      socketPath: "/tmp/pi-mission/exec.sock", method: "POST",
      signal: AbortSignal.any(signals),
    }, ok);
    req.on("error", fail);
    req.end(JSON.stringify({ argv, cwd, stdin, origin: process.cwd(),
      caller: process.pid, tool: toolContext.getStore() ?? "bash" }));
  });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response) {
    if (onData && response.statusCode === 200) onData(chunk);
    else {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) throw new Error("Guest output exceeds 16 MiB");
      chunks.push(chunk);
    }
  }
  const output = Buffer.concat(chunks);
  const exitCode = Number(response.trailers["exit-code"]);
  if (response.statusCode !== 200 || !Number.isInteger(exitCode)) {
    throw new Error(`Guest unavailable: ${output}`);
  }
  return { exitCode, output };
}

async function checked(argv, options) {
  const { exitCode, output } = await guest(argv, options);
  if (exitCode !== 0) throw new Error(output.toString() || `${argv[0]} failed (${exitCode})`);
  return output;
}

const shell = {
  exec: (command, cwd, { signal, timeout, onData }) =>
    guest(["/bin/bash", "-c", command], { cwd, signal, timeout, onData }),
};

function files(signal) {
  const run = (...argv) => checked(argv, { signal });
  return {
    access: path => run("test", "-r", path),
    exists: async path => (await guest(["test", "-e", path], { signal })).exitCode === 0,
    readFile: path => run("cat", path),
    detectImageMimeType: async path => ({
      ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
      ".webp": "image/webp", ".gif": "image/gif",
    })[extname(path).toLowerCase()] ?? null,
    mkdir: path => run("mkdir", "-p", path),
    writeFile: (path, stdin) => checked(["sh", "-c", 'cat > "$1"', "write", path], { signal, stdin }),
    stat: async path => {
      const { exitCode } = await guest(["test", "-d", path], { signal });
      return { isDirectory: () => exitCode === 0 };
    },
    readdir: async path => JSON.parse((await run("python3", "-c",
      "import json,os,sys; print(json.dumps(os.listdir(sys.argv[1])))", path)).toString()),
    glob: async (pattern, cwd, { limit }) => {
      const { exitCode, output } = await guest(["rg", "--files", "--hidden", "-0",
        "-g", pattern, "-g", "!.git", "-g", "!node_modules"], { cwd, signal });
      if (exitCode > 1) throw new Error(output.toString());
      return output.toString().split("\0").filter(Boolean).slice(0, limit);
    },
  };
}

// Herdr can briefly list a newly allocated pane with neither agent nor
// session. Wait for its Pi report to become observable before Herdsman
// checks placement. Never substitute identity data or retry a conflict.
async function waitForRegistration(event, ctx) {
  const pane = process.env.HERDR_PANE_ID;
  if (ctx.mode !== "tui" || event.reason !== "startup" || !pane || !process.env.HERDR_SOCKET_PATH) return;
  const deadline = performance.now() + 2000;
  while (performance.now() < deadline) {
    try {
      const { stdout } = await promisify(execFile)("herdr", ["agent", "list"], { timeout: 500 });
      const rows = JSON.parse(stdout).result.agents.filter(a => a.pane_id === pane);
      if (rows.length > 1 || rows[0]?.agent || rows[0]?.agent_session) return;
    } catch {
      return; // Herdsman owns the authoritative decision and error reporting.
    }
    await delay(50);
  }
}

export default function route(pi) {
  pi.on("session_start", waitForRegistration);
  const cwd = process.cwd();
  for (const create of [createReadToolDefinition, createWriteToolDefinition,
    createEditToolDefinition, createLsToolDefinition, createFindToolDefinition]) {
    const definition = create(cwd);
    pi.registerTool({
      ...definition,
      execute(id, params, signal, update, ctx) {
        return toolContext.run(definition.name, () =>
          create(cwd, { operations: files(signal) }).execute(id, params, signal, update, ctx));
      },
    });
  }
  const bash = createBashToolDefinition(cwd, { operations: shell, exposeSessionEnvironment: false });
  pi.registerTool({
    ...bash,
    promptGuidelines: [
      ...bash.promptGuidelines ?? [],
      "Bash runs in an isolated Gondolin guest. Use mise for missing CLI tools: mise exec tool@version -- command. Prefer pinned prebuilt binaries. Never auto-trust a project, disable verification or install tools on the coordinator. Report unsupported packages.",
    ],
  });
  pi.on("user_bash", () => ({ operations: shell }));
  pi.registerTool({
    ...createGrepToolDefinition(cwd),
    async execute(_id, params, signal, _update, ctx) {
      const args = ["rg", "--hidden", "--line-number", "--no-heading", "--with-filename",
        "--color=never", "-g", "!.git"];
      if (params.ignoreCase) args.push("-i");
      if (params.literal) args.push("-F");
      if (params.glob) args.push("-g", params.glob);
      if (params.context) args.push("-C", String(params.context));
      args.push("--", params.pattern, resolve(ctx?.cwd || cwd, params.path || "."));
      const { exitCode, output } = await toolContext.run("grep", () => guest(args, { signal }));
      if (exitCode > 1) throw new Error(output.toString());
      const truncated = truncateHead(output.toString(), { maxLines: params.limit ?? 100 });
      const text = exitCode === 1 ? "No matches found" :
        truncated.content + (truncated.truncated ? "\n[Output truncated]" : "");
      return { content: [{ type: "text", text }], details: { truncation: truncated } };
    },
  });
}
