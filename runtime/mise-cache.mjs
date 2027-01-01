import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, statfs } from "node:fs/promises";
import { RealFSProvider } from "@earendil-works/gondolin";

const volume = "/mission-cache";
const guest = "/var/lib/mission-mise";

export async function cacheNamespace() {
  const { checksums } = JSON.parse(await readFile("/opt/guest/manifest.json", "utf8"));
  if (!/^[a-f0-9]{64}$/.test(checksums?.rootfs ?? "")) throw Error("Missing guest fingerprint");
  if (await realpath(volume) !== volume || (await statfs(volume)).type === 0x01021994 ||
      !(await readFile("/proc/self/mountinfo", "utf8")).split("\n").some(line => line.split(" ")[4] === volume)) {
    throw Error("Expected a dedicated disk volume for mise");
  }
  return checksums.rootfs;
}

export async function mountCache(image, root, binding, env, mounts) {
  // Use one flat, controller-owned namespace. No path or key from guest Git.
  const key = createHash("sha256").update(JSON.stringify([image, root, binding ?? null])).digest("hex");
  for (const kind of ["installs", "cache"]) {
    const path = `${volume}/${key}-${kind}`;
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0 ||
        await realpath(path) !== path) throw Error("Unsafe mission cache directory");
    mounts[`${guest}/${kind}`] = new RealFSProvider(path);
  }
  Object.assign(env, {
    MISE_SYSTEM_DATA_DIR: "/opt/mise",
    MISE_DATA_DIR: guest,
    MISE_CACHE_DIR: `${guest}/cache`,
    MISE_STATE_DIR: "/root/.local/state/mise",
    MISE_PARANOID: "1",
  });
}
