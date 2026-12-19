import assert from "node:assert/strict";
import { github } from "/opt/pi/runtime/github.mjs";

const project = "example/app";
let token = "first";
const { httpHooks, env } = github(project, () => token);
const api = `https://api.github.com/repos/${project}`;
const git = `https://github.com/${project}.git`;
for (const [url, method, allowed] of [
  [api, "GET", true],
  [`${api}/issues/1`, "GET", true],
  [`${api}/issues/1`, "PATCH", false],
  [`${api}2`, "GET", false],
  [`${api}/../other`, "GET", false],
  ["https://api.github.com/graphql", "POST", false],
  ["https://example.org", "GET", false],
  [`${git}/git-upload-pack`, "POST", true],
  [`${git}/git-receive-pack`, "POST", false],
]) {
  assert.equal(await httpHooks.isRequestAllowed(new Request(url, { method })), allowed, url);
}
for (token of ["first", "rotated"]) {
  assert.notEqual(env.GH_TOKEN, token);
  const request = new Request(api, { headers: { authorization: `Bearer ${env.GH_TOKEN}` } });
  assert.equal((await httpHooks.onRequest(request)).headers.get("authorization"), `Bearer ${token}`);
}
const request = new Request(`${git}/info/refs`, { headers: { authorization: "Bearer ignored" } });
assert.equal((await httpHooks.onRequest(request)).headers.get("authorization"), null);
