import { readFile } from "node:fs/promises";
import { createHttpHooks } from "@earendil-works/gondolin";

// Expose only read operations for the configured project. The token stays
// on the runtime side of the HTTP proxy, never in the guest environment.
export function github(project, readToken) {
  if (!project) return createHttpHooks({ allowedHosts: [] });
  if (!/^[\w.-]+\/[\w.-]+$/.test(project)) throw new Error("Invalid GitHub project");
  const api = `/repos/${project}`;
  const repo = `/${project}.git`;
  const hooks = createHttpHooks({
    allowedHosts: ["api.github.com", "github.com"],
    isRequestAllowed(req) {
      const { protocol, hostname, port, pathname } = new URL(req.url);
      if (protocol !== "https:" || port || /%2f|%5c/i.test(pathname)) return false;
      if (hostname === "api.github.com") {
        return ["GET", "HEAD"].includes(req.method) &&
          (pathname === api || pathname.startsWith(`${api}/`));
      }
      return hostname === "github.com" && (
        (req.method === "GET" && pathname === `${repo}/info/refs`) ||
        (req.method === "POST" && pathname === `${repo}/git-upload-pack`)
      );
    },
    async onRequest(req) {
      req.headers.delete("authorization");
      if (new URL(req.url).hostname === "api.github.com") {
        const token = await readToken();
        if (token) req.headers.set("authorization", `Bearer ${token}`);
      }
      return req;
    },
  });
  // gh requires a credential before making requests; the proxy replaces it.
  return { ...hooks, env: { GH_TOKEN: "gondolin-placeholder", GH_NO_UPDATE_NOTIFIER: "1" } };
}

export async function currentToken() {
  for (const file of ["/tmp/pi-mission/github-token", "/run/secrets/pi-github"]) {
    try {
      const value = (await readFile(file, "utf8")).trim();
      return value === "offline" ? undefined : value;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
