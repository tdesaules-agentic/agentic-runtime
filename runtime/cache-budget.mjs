import { lstat, opendir, readdir, rm, utimes } from "node:fs/promises";
import { RealFSProvider, VirtualProvider } from "@earendil-works/gondolin";

// Logical storage, including a minimum charge for small files and directories.
const block = 4096;
const cost = size => Math.max(block, Math.ceil(size / block) * block);
const chargeFor = stat => stat.isDirectory() ? block : cost(stat.size);
const full = () => Object.assign(Error("Mission mise cache quota exceeded"), { code: "ENOSPC" });

async function usage(root) {
  const pending = [root];
  let bytes = 0;
  while (pending.length) {
    const dir = await opendir(pending.pop());
    for await (const entry of dir) {
      const path = `${dir.path}/${entry.name}`;
      const stat = await lstat(path);
      bytes += chargeFor(stat);
      if (stat.isDirectory()) pending.push(path);
    }
  }
  return bytes;
}

// The SDK forwards a custom provider through its object adapter. Direct
// RealFSProvider mounts would bypass accounting in the native daemon.
export class CacheProvider extends VirtualProvider {
  constructor(path, budget) {
    super();
    this.fs = new RealFSProvider(path);
    this.budget = budget;
  }
  charge(delta, operation) {
    if (delta > 0 && this.budget.used + delta > this.budget.limit) throw full();
    const result = operation();
    this.budget.used += delta;
    return result;
  }
  entry(path) {
    try { return this.fs.lstatSync(path); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }
  // Keep each size check and its mutation in one event-loop turn.
  async open(path, flags, mode) {
    if (flags === "r") return this.fs.open(path, flags);
    if (flags !== "w" && flags !== "r+") throw Error("Unexpected cache open mode");
    const before = this.entry(path);
    if (before && !before.isFile()) throw Error("Expected regular cache file");
    const delta = !before ? block : flags === "w" ? block - cost(before.size) : 0;
    const file = this.charge(delta, () => this.fs.openSync(path, flags, mode));
    const resize = (size, growOnly, op) => {
      const old = file.statSync().size;
      if (!Number.isSafeInteger(size) || size < 0) throw full();
      return this.charge(cost(growOnly ? Math.max(old, size) : size) - cost(old), op);
    };
    return {
      close: () => file.close(),
      truncate: size => resize(size, false, () => file.truncateSync(size)),
      write: (buffer, offset, length, at) => ({
        bytesWritten: resize(at + length, true, () => file.writeSync(buffer, offset, length, at)),
      }),
    };
  }
  async lstat(path) { return this.fs.lstatSync(path); }
  async readdir(path, options) { return this.fs.readdirSync(path, options); }
  async readlink(path) { return this.fs.readlinkSync(path); }
  async chmod(path, mode) { this.fs.chmodSync(path, mode); }
  async mkdir(path, options) { this.charge(block, () => this.fs.mkdirSync(path, options)); }
  async rmdir(path) { this.charge(-block, () => this.fs.rmdirSync(path)); }
  async symlink(target, path) { this.charge(block, () => this.fs.symlinkSync(target, path)); }
  async unlink(path) {
    const stat = this.fs.lstatSync(path);
    this.charge(-cost(stat.size), () => this.fs.unlinkSync(path));
  }
  async rename(from, to) {
    if (from === to) return;
    const dest = this.entry(to);
    if (dest && this.fs.lstatSync(from).ino === dest.ino) return;
    this.charge(dest ? -chargeFor(dest) : 0, () => this.fs.renameSync(from, to));
  }
}

// One controller owns the dedicated volume. Serialize admission, release
// and expiry so a pending boot or closing VM never races with eviction.
export class CachePool {
  constructor(volume, limit, total, retentionMs) {
    if (total < limit) throw Error("Total cache budget below one mission");
    Object.assign(this, { volume, limit, total, retentionMs });
    this.live = new Set();
    this.pending = Promise.resolve();
  }
  serialize(fn) {
    const task = this.pending.then(fn);
    this.pending = task.catch(() => {});
    return task;
  }
  async clean(incoming) {
    const entries = new Map();
    for (const name of await readdir(this.volume)) {
      const key = /^([a-f0-9]{64})-(?:cache|installs)$/.exec(name)?.[1];
      if (!key || this.live.has(key)) continue;
      const path = `${this.volume}/${name}`;
      const stat = await lstat(path);
      if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) continue;
      const entry = entries.get(key) ?? { paths: [], used: 0, last: 0 };
      entry.paths.push(path);
      entry.last = Math.max(entry.last, stat.mtimeMs);
      entry.used += await usage(path);
      entries.set(key, entry);
    }
    let remaining = this.total - (this.live.size + (incoming ? 1 : 0)) * this.limit;
    if (remaining < 0) throw full();
    const cutoff = Date.now() - this.retentionMs;
    for (const [key, entry] of [...entries].sort((a, b) => b[1].last - a[1].last)) {
      if (entry.last < cutoff || entry.used > this.limit || (key !== incoming && entry.used > remaining)) {
        for (const path of entry.paths) await rm(path, { recursive: true, force: true });
        entries.delete(key);
      } else if (key !== incoming) remaining -= entry.used;
    }
    return entries.get(incoming)?.used ?? 0;
  }
  acquire(key) {
    return this.serialize(async () => {
      if (this.live.has(key)) throw Error("Mission cache still active");
      const used = await this.clean(key);
      this.live.add(key);
      return { used, limit: this.limit };
    });
  }
  release(key) {
    return this.serialize(async () => {
      const now = new Date();
      for (const kind of ["cache", "installs"]) {
        const path = `${this.volume}/${key}-${kind}`;
        const stat = await lstat(path).catch(error => {
          if (error.code !== "ENOENT") throw error;
        });
        if (stat?.isDirectory()) await utimes(path, now, now);
      }
      this.live.delete(key);
    });
  }
  prune() { return this.serialize(() => this.clean()); }
}
