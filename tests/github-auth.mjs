import assert from "node:assert/strict";
import test from "node:test";
import { githubAuth, githubEnv, parseMissions } from "../runtime/github-auth.mjs";

const config = { project: "example/demo", access: "write" };
const root = "/workspace/demo";
const missions = { demo: config, reader: { ...config, access: "read" } };
test("invalid mission policies fail before guest startup", () => {
  for (const raw of ["null", "[]", "false", '{"../bad":{}}',
    '{"demo":{"project":"one/two","access":"admin"}}',
    '{"demo":{"project":"one/../two","access":"write"}}']) {
    assert.throws(() => parseMissions(raw));
  }
  assert.deepEqual(parseMissions(JSON.stringify(missions)), missions);
});
const repo = `https://github.com/${config.project}.git`;
const discovery = `${repo}/info/refs?service=git-receive-pack`;
const upload = {
  method: "POST",
  headers: { "content-type": "application/x-git-receive-pack-request" },
};

test("discovery and upload read the current installation credential separately", async () => {
  for (const [req, token] of [[new Request(discovery), "first"],
    [new Request(`${repo}/git-receive-pack`, upload), "rotated"]]) {
    const result = await githubAuth(root, missions, async () => ({ ...config, token }))(req);
    assert.equal(result.headers.get("authorization"),
      `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`);
  }
});

test("unrelated web traffic and other missions never load the credential", async () => {
  for (const [url, mission = root, options] of [
    [discovery, "/workspace/other"],
    [discovery, "/workspace/reader"],
    [discovery.replace("https:", "http:")],
    [discovery.replace("github.com", "github.com.example.org")],
    [discovery.replace("demo.git", "other.git")],
    [`${repo}/git-receive-pack`, root, { method: "POST" }],
    [`${repo}/git-receive-pack?extra`, root, upload],
    ["https://api.github.com/repos/example/demo2"],
    ["https://api.github.com/repos/example/demo/pulls", "/workspace/reader", { method: "POST" }],
    ["https://api.github.com/graphql", root, { method: "POST" }],
  ]) {
    const req = new Request(url, options);
    await githubAuth(mission, missions, assert.fail)(req);
    assert.equal(req.headers.has("authorization"), false);
  }
});

test("missing and mismatched credentials fail without anonymous retries", async () => {
  for (const credential of [undefined, { project: "other/demo", token: "wrong" }]) {
    const req = new Request(discovery);
    const result = await githubAuth(root, missions, async () => credential)(req);
    assert.equal(result.status, 503);
    assert.equal(req.headers.has("authorization"), false);
  }
});

test("REST tokens rotate and remain scoped to the configured project", async () => {
  let token = "first";
  const hook = githubAuth(root, missions, async name => {
    assert.equal(name, "demo");
    return { ...config, token };
  });
  for (const method of ["GET", "POST"]) {
    const req = new Request("https://api.github.com/repos/example/demo/pulls", {
      method, headers: { authorization: `Bearer ${githubEnv.GH_TOKEN}` },
    });
    assert.equal((await hook(req)).headers.get("authorization"), `Bearer ${token}`);
    token = "rotated";
  }
});

test("delivery operations authenticate exact write routes and preserve the request body", async () => {
  const hook = githubAuth(root, missions, async () => ({ ...config, token: "fixture" }));
  for (const [method, path, body] of [
    ["PUT", "pulls/5/merge", { sha: "a".repeat(40), merge_method: "merge" }],
    ["POST", "issues/2/comments", { body: "QA evidence" }],
    ["PATCH", "issues/2", { state: "closed", state_reason: "completed" }],
  ]) {
    const req = new Request(`https://api.github.com/repos/example/demo/${path}`,
      { method, body: JSON.stringify(body) });
    const result = await hook(req);
    assert.equal(result.headers.get("authorization"), "Bearer fixture");
    assert.deepEqual(await result.json(), body);
  }
});

test("merge and closure guards run before retrieving any credential", async () => {
  const api = "https://api.github.com/repos/example/demo";
  const hook = githubAuth(root, missions, assert.fail);
  for (const body of ["{}", "not JSON", '{"sha":"abc123"}']) {
    assert.equal((await hook(new Request(`${api}/pulls/5/merge`, { method: "PUT", body }))).status, 400);
  }
  assert.equal((await hook(new Request(`${api}/issues/2`, {
    method: "PATCH", body: '{"state":"closed","title":"unexpected"}',
  }))).status, 400);
  for (const [mission, path] of [
    ["/workspace/reader", `${api}/pulls/5/merge`],
    [root, `${api}/pulls/5/merge/extra`],
    [root, `${api}/contents/file`],
    [root, `${api}2/pulls/5/merge`],
  ]) {
    const req = new Request(path, { method: "PUT", body: JSON.stringify({ sha: "a".repeat(40) }) });
    assert.equal((await githubAuth(mission, missions, assert.fail)(req)).headers.has("authorization"), false);
  }
});
