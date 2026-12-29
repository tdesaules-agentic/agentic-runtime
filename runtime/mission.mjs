import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { VM, RealFSProvider, ReadonlyProvider, createHttpHooks } from "@earendil-works/gondolin";
import { githubAuth, githubEnv, parseMissions } from "./github-auth.mjs";

const githubMissions = parseMissions(process.env.PI_GITHUB_MISSIONS);

// One Herdr runtime; a separate guest for each direct child of /workspace.
const dir = "/tmp/pi-mission";
await mkdir(dir, { mode: 0o700, recursive: true });
const socket = `${dir}/exec.sock`;
await rm(socket, { force: true });
// Initialize only presentation preferences, never credentials, from the host.
if (existsSync("/opt/preferences")) {
  const agent = "/home/pi/.pi/agent";
  await mkdir(`${agent}/themes`, { recursive: true });
  await mkdir("/home/pi/.config/herdr", { recursive: true });
  for (const name of ["themes/nord.json", "fast-tui.json", "AGENTS.md"]) {
    await copyFile(`/opt/preferences/${name}`, `${agent}/${name}`);
  }
  await copyFile("/opt/preferences/herdr.toml", "/home/pi/.config/herdr/config.toml");
  const file = `${agent}/settings.json`;
  const settings = JSON.parse(await readFile(file, "utf8"));
  settings.theme = "nord";
  settings.defaultProvider ??= "openai";
  settings.defaultModel ??= "gpt-6.3-astra";
  await writeFile(file, JSON.stringify(settings, null, 2), { mode: 0o600 });
}
const missions = new Map();
const idleMs = 30 * 60 * 1000;

async function startGuest(root) {
  const env = Object.hasOwn(githubMissions, root.slice("/workspace/".length)) ? { ...githubEnv } : {};
  const { httpHooks } = createHttpHooks({
    allowedHosts: ["*"],
    blockInternalRanges: true,
    onRequest: githubAuth(root, githubMissions),
  });
  const mounts = { [root]: new RealFSProvider(root) };
  mounts["/opt/agentic"] = new ReadonlyProvider(new RealFSProvider("/opt/pi/runtime/guest"));
  const skills = "/home/pi/.agents/skills";
  if (existsSync(skills)) mounts[skills] = new ReadonlyProvider(new RealFSProvider(skills));
  const vm = await VM.create({
    sandbox: { vmm: "krun", imagePath: "/opt/guest" },
    sessionLabel: root, httpHooks, env, allowWebSockets: true, vfs: { mounts },
  });
  try {
    const probe = await vm.exec(["/bin/bash", "-ec", `
      git config --global --add safe.directory "$PWD"
      git config --global --add safe.directory "$PWD/*"
      uname -r
    `], { cwd: root });
    if (!probe.ok) throw new Error("Guest preflight failed: " + probe.stderr);
    console.log("Gondolin krun ready:", root, probe.stdout.trim());
    return vm;
  } catch (error) {
    await vm.close();
    throw error;
  }
}

async function acquire(cwd) {
  const name = /^\/workspace\/([a-zA-Z0-9][a-zA-Z0-9._-]*)(?:\/|$)/.exec(cwd)?.[1];
  if (!name || resolve(cwd) !== cwd) throw new Error("Launch Pi inside /workspace/<mission>");
  const root = `/workspace/${name}`;
  if (await realpath(root) !== root) throw new Error("Mission roots cannot be symlinks");
  let entry = missions.get(root);
  if (!entry) {
    // Install the promise before awaiting it: concurrent tools share one boot.
    entry = { ready: startGuest(root), users: 0 };
    missions.set(root, entry);
    entry.ready.catch(() => missions.delete(root));
  }
  clearTimeout(entry.timer);
  entry.users++;
  const vm = await entry.ready;
  return {
    vm,
    release() {
      if (--entry.users !== 0) return;
      entry.timer = setTimeout(() => {
        missions.delete(root);
        vm.close().catch(error => console.error("Guest cleanup:", error.message));
      }, idleMs).unref();
    },
  };
}

const server = createServer(async (req, res) => {
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  let mission;
  try {
    const { argv, cwd, stdin, origin } = await json(req);
    if (!Array.isArray(argv) || !argv.length || !argv.every(s => typeof s === "string")) {
      throw new Error("Expected guest argv");
    }
    // Never pass Pi's env, token or shell settings through to the guest.
    // A tool argument (e.g. find.path) must never select another VM.
    mission = await acquire(origin);
    const proc = mission.vm.exec(argv, {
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
  } finally {
    mission?.release();
  }
});

try {
  server.listen(socket);
  await once(server, "listening");
  // Herdr's SSH client requires the server to lead its own POSIX session.
  const children = [spawn("herdr", ["server"], { stdio: "inherit", detached: true })];
  if (existsSync("/run/agentic-ssh")) {
    children.push(spawn("/usr/sbin/sshd", ["-D", "-e", "-f", "/opt/pi/runtime/sshd_config"],
      { stdio: "inherit" }));
  }
  const stop = () => children.forEach(child => child.kill("SIGTERM"));
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, stop);
  try {
    const [code] = await Promise.race(children.map(child => once(child, "exit")));
    process.exitCode = code ?? 1;
  } finally {
    stop();
  }
} finally {
  server.close();
  server.closeAllConnections();
  await Promise.allSettled([...missions.values()].map(async entry => (await entry.ready).close()));
  await rm(dir, { recursive: true, force: true });
}
