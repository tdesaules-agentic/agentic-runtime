import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { VM, RealFSProvider, ReadonlyProvider, createHttpHooks } from "@earendil-works/gondolin";

// One container per mission. Only its coordinator and child processes see
// the private socket; no agent gets a handle to the VM lifecycle.
const dir = "/tmp/pi-mission";
await mkdir(dir, { mode: 0o700, recursive: true });
const socket = `${dir}/exec.sock`;
await rm(socket, { force: true });
const { httpHooks } = createHttpHooks({ allowedHosts: [] });
const mounts = { "/workspace": new RealFSProvider("/workspace") };
const skills = "/home/pi/.agents/skills";
if (existsSync(skills)) mounts[skills] = new ReadonlyProvider(new RealFSProvider(skills));
const vm = await VM.create({
  sandbox: { vmm: "krun", imagePath: "/opt/guest" },
  httpHooks,
  allowWebSockets: false,
  vfs: { mounts },
});

const server = createServer(async (req, res) => {
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const { argv, cwd, stdin } = await json(req);
    if (!Array.isArray(argv) || !argv.length || !argv.every(s => typeof s === "string")) {
      throw new Error("Expected guest argv");
    }
    // Never pass Pi's env, token or shell settings through to the guest.
    const proc = vm.exec(argv, {
      cwd, stdin, signal: abort.signal, stdout: "pipe", stderr: "pipe",
    });
    res.writeHead(200, { Trailer: "Exit-Code" });
    for await (const chunk of proc.output()) {
      if (!res.write(chunk.data)) await once(res, "drain", { signal: abort.signal });
    }
    const result = await proc;
    res.addTrailers({ "Exit-Code": String(result.exitCode) });
    res.end();
  } catch (error) {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end(error.message);
  }
});

try {
  // The guest runs as root, while the shared checkout belongs to uid 1000.
  const probe = await vm.exec(["/bin/bash", "-ec", `
    test -d /workspace
    git config --global --add safe.directory /workspace
    git config --global --add safe.directory '/workspace/*'
    uname -r
  `]);
  if (!probe.ok) throw new Error("Guest preflight failed: " + probe.stderr);
  console.log("Gondolin krun ready:", probe.stdout.trim());
  server.listen(socket);
  await once(server, "listening");
  const herdr = spawn("herdr", ["server"], { stdio: "inherit" });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => herdr.kill(sig));
  const [code] = await once(herdr, "exit");
  process.exitCode = code ?? 1;
} finally {
  server.close();
  server.closeAllConnections();
  await vm.close();
  await rm(dir, { recursive: true, force: true });
}
