import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

process.umask(0o077);
if (process.getuid() !== 1000 || process.env.PI_GITHUB_MISSIONS) throw Error("Unexpected lab identity");
const home = process.env.HOME;
const profile = `${home}/.pi/agent`;
for (const path of [`${profile}/agents`, `${profile}/pi-herdsman`, `${profile}/sessions`]) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}
writeFileSync(`${profile}/settings.json`, '{"theme":"dark","packages":[]}\n');
writeFileSync(`${profile}/pi-herdsman/config.json`, '{"maxAgentDepth":2,"projectsDirectory":"/workspace"}\n');
for (const [name, model, children] of [["guest-reader", "worker", "guest-child"], ["guest-child", "child", ""]]) {
  writeFileSync(`${profile}/agents/${name}.md`, `---
name: ${name}
description: Isolated Core probe.
model: probe/${model}
agents: [${children}]
tools: [read]
noBuiltinTools: true
noExtensions: true
extensions: [/opt/pi/runtime/tools.mjs, /opt/pi/probe.mjs]
noSkills: true
---
Read only the synthetic guest marker.
`);
}
for (const name of ["alpha", "beta"]) {
  const cwd = `/workspace/${name}`;
  execFileSync("git", ["init", "-q", "-b", "main", cwd]);
  execFileSync("git", ["-c", "user.name=Lab", "-c", "user.email=lab@example.invalid",
    "commit", "-qm", "fixture", "--allow-empty"], { cwd });
}
mkdirSync("/run/agentic-ssh", { recursive: true, mode: 0o700 });
execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", "/run/agentic-ssh/host_ed25519"]);
execFileSync("hc", ["server", "start"], { stdio: "inherit" });
await import("./runtime/mission.mjs");
