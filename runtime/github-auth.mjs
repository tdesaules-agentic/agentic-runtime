import { readFile } from "node:fs/promises";

const placeholder = "gondolin-placeholder";
export const githubEnv = { GH_TOKEN: placeholder, GH_NO_UPDATE_NOTIFIER: "1" };

export function parseMissions(raw = "{}") {
  const missions = JSON.parse(raw);
  if (!missions || typeof missions !== "object" || Array.isArray(missions)) {
    throw new Error("Expected a GitHub mission map");
  }
  for (const [name, config] of Object.entries(missions)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) ||
        typeof config?.project !== "string" ||
        !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(config.project) ||
        !["read", "write"].includes(config.access)) {
      throw new Error("Invalid GitHub mission binding");
    }
  }
  return missions;
}

// Only the host chooses a repository and access level. Never trust a guest remote.
function protocol(req, { project, access }) {
  const url = new URL(req.url);
  if (url.username || url.password || /%2f|%5c/i.test(url.pathname)) return;
  const write = access === "write";
  if (url.origin === "https://api.github.com") {
    const base = `/repos/${project}`;
    if (["GET", "HEAD"].includes(req.method) &&
        (url.pathname === base || url.pathname.startsWith(`${base}/`))) return "rest";
    if (write && req.method === "POST" &&
        [base + "/issues", base + "/pulls"].includes(url.pathname)) return "rest";
    if (!write || !url.pathname.startsWith(`${base}/`) || url.search) return;
    const route = url.pathname.slice(base.length);
    if (req.method === "PUT" && /^\/pulls\/[1-9]\d*\/merge$/.test(route)) return "merge";
    if (req.method === "POST" && /^\/issues\/[1-9]\d*\/comments$/.test(route)) return "rest";
    if (req.method === "PATCH" && /^\/issues\/[1-9]\d*$/.test(route)) return "close";
  }
  if (url.origin !== "https://github.com") return;
  for (const repo of [`/${project}.git`, `/${project}`]) {
    for (const service of write ? ["git-upload-pack", "git-receive-pack"] : ["git-upload-pack"]) {
      if (req.method === "GET" && url.pathname === `${repo}/info/refs` &&
          url.search === `?service=${service}`) return "git";
      if (req.method === "POST" && url.pathname === `${repo}/${service}` && !url.search &&
          req.headers.get("content-type") === `application/x-${service}-request`) return "git";
    }
  }
}

export function githubAuth(root, missions, load = loadCredential) {
  const name = /^\/workspace\/([a-zA-Z0-9][a-zA-Z0-9._-]*)$/.exec(root)?.[1];
  const config = name && Object.hasOwn(missions, name) ? missions[name] : null;
  return async req => {
    const auth = req.headers.get("authorization");
    if (auth === `Bearer ${placeholder}` || auth === `token ${placeholder}`) {
      req.headers.delete("authorization");
    }
    const kind = config && protocol(req, config);
    if (!kind) return req;
    if (kind === "merge" || kind === "close") {
      const body = await req.clone().json().catch(() => null);
      if (kind === "merge" && !(typeof body?.sha === "string" && /^[0-9a-f]{40}$/i.test(body.sha))) {
        return new Response("Expected the reviewed PR head SHA", { status: 400 });
      }
      if (kind === "close" && (body?.state !== "closed" ||
          Object.keys(body).some(key => !["state", "state_reason"].includes(key)))) {
        return new Response("Only issue closure is supported", { status: 400 });
      }
    }
    const credential = await load(name);
    if (!credential || credential.project !== config.project ||
        credential.access !== config.access || !credential.token) {
      if (req.method === "GET" && !req.url.endsWith("?service=git-receive-pack")) return req;
      return new Response("GitHub App unavailable: refresh agentic-github.service", { status: 503 });
    }
    req.headers.set("authorization", kind !== "git" ? `Bearer ${credential.token}` :
      `Basic ${Buffer.from(`x-access-token:${credential.token}`).toString("base64")}`);
    return req;
  };
}

async function loadCredential(name) {
  try {
    return JSON.parse(await readFile(`/tmp/pi-mission/github-${name}.json`, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
