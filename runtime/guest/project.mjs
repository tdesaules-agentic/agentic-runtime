// Executed inside the guest, never run project Git hooks on the coordinator.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, realpathSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function identify(remote) {
  const scp = /^git@([^:]+):(.+)$/.exec(remote);
  const url = new URL(scp ? `ssh://git@${scp[1]}/${scp[2]}` : remote);
  const forge = { "github.com": "github", "gitlab.com": "gitlab" }[url.hostname];
  const parts = url.pathname.slice(1).replace(/\.git$/, "").split("/");
  if (!["github", "gitlab"].includes(forge) || !["ssh:", "https:"].includes(url.protocol) ||
      url.port || url.search || url.hash || parts.length < 2 || (forge === "github" && parts.length !== 2) ||
      parts.some(p => !/^[\w.-]+$/.test(p))) throw Error("Unsupported origin");
  return { forge, project: parts.join("/"), transport: url.protocol.slice(0, -1) };
}

export function project(root, [operation, issue, slug, base = "origin/HEAD"]) {
  const git = (...args) => execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  if (realpathSync(root) !== root || git("rev-parse", "--show-toplevel") !== root ||
      !lstatSync(join(root, ".git")).isDirectory()) throw Error("Run from the primary checkout");
  const origin = identify(git("remote", "get-url", "origin"));
  const inventory = git("worktree", "list", "--porcelain").split("\n\n").map(record => {
    const fields = record.split("\n");
    return {
      path: fields[0].slice(9), head: fields[1]?.slice(5),
      branch: fields.find(f => f.startsWith("branch refs/heads/"))?.slice(18),
      locked: fields.some(f => /^locked|^prunable/.test(f)),
    };
  });
  if (operation === "inspect") return { ...origin, worktrees: inventory };
  if (operation !== "open" || !/^[1-9]\d*$/.test(issue) ||
      !/^(feat|fix|docs|refactor|release)\/[a-z0-9][a-z0-9.-]*$/.test(slug) ||
      !/^origin\/[\w./-]+$/.test(base)) throw Error("Expected open NUMBER TYPE/slug [origin/target]");
  const branch = slug.replace("/", `/${issue}-`);
  git("check-ref-format", "--branch", branch);
  const dir = join(root, ".worktrees");
  const path = join(dir, issue);
  const current = inventory.find(w => w.path === path);
  const other = new RegExp(`^(feat|fix|docs|refactor|release)/${issue}-`);
  const conflicts = git("for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin")
    .split("\n").map(ref => ref.replace(/^origin\//, "")).filter(ref => other.test(ref) && ref !== branch);
  if (conflicts.length) throw Error("Another branch already owns this issue");
  if (current) {
    if (current.locked || current.branch !== branch || realpathSync(path) !== path ||
        git("-C", path, "branch", "--show-current") !== branch) throw Error("Worktree mismatch");
    return { ...origin, ...current, reused: true };
  }
  if (existsSync(path) || inventory.some(w => w.branch === branch)) throw Error("Occupied worktree");
  const start = git("rev-parse", "--verify", `${base}^{commit}`);
  const existing = git("for-each-ref", "--format=%(refname)", `refs/heads/${branch}`, `refs/remotes/origin/${branch}`);
  if (existing) throw Error("Inspect existing branch before recovery");
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  if (realpathSync(dir) !== dir) throw Error("Worktree root cannot be a link");
  const info = join(root, ".git/info");
  mkdirSync(info, { recursive: true });
  if (realpathSync(info) !== info) throw Error("Unexpected Git metadata path");
  const exclude = join(info, "exclude");
  if (!git("ls-files", "--", ".worktrees").length) {
    if (!existsSync(exclude) || !readFileSync(exclude, "utf8").split("\n").includes("/.worktrees/")) {
      appendFileSync(exclude, "\n/.worktrees/\n", { flag: existsSync(exclude) ? "a" : "ax" });
    }
  } else throw Error("Worktree directory overlaps tracked files");
  git("worktree", "add", "-b", branch, path, start);
  return { ...origin, path, branch, head: start, reused: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = resolve(process.cwd());
    if (!/^\/workspace\/[\w.-]+$/.test(root)) throw Error("Run from /workspace/<mission>");
    console.log(JSON.stringify(project(root, process.argv.slice(2))));
  } catch (error) {
    // Neither raw origin URLs nor Git's stderr belong in mission logs.
    console.error(error.code || error.stderr ? "Project check failed; inspect checkout and refs" : error.message);
    process.exitCode = 1;
  }
}
