import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { identify, project } from "../runtime/guest/project.mjs";

test("redact URL credentials and support GitLab groups", () => {
  assert.deepEqual(identify("https://example:fixture@github.com/org/demo.git"),
    { forge: "github", project: "org/demo", transport: "https" });
  assert.equal(identify("git@gitlab.com:org/team/demo.git").project, "org/team/demo");
  assert.throws(() => identify("https://other.invalid/demo/repo"));
});

test("reuse the same branch without discarding changes or adopting other issues", t => {
  const root = mkdtempSync(join(tmpdir(), "project-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", root, ...args]);
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "git@github.com:org/repo.git");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "test", "--allow-empty");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const args = ["open", "1", "feat/one", "origin/main"];
  const first = project(root, args);
  const path = join(first.path, "in-progress");
  writeFileSync(path, "preserve");
  assert.equal(project(root, args).reused, true);
  assert.throws(() => project(root, ["open", "1", "fix/different", "origin/main"]));
  assert.equal(readFileSync(path, "utf8"), "preserve");
  assert.equal(project(root, ["open", "2", "fix/two", "origin/main"]).branch, "fix/2-two");
  assert.equal(project(root, ["inspect"]).worktrees.length, 3);
});
