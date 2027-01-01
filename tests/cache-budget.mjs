import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, utimes, symlink, readdir } from "node:fs/promises";
import { test } from "node:test";
import { CachePool, CacheProvider } from "./cache-budget.mjs";

const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
const page = 4096;
async function fixture(t) {
  const path = await mkdtemp("/tmp/cache-budget-");
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("both mounts share a budget; sparse growth and concurrent writes are bounded", async t => {
  const path = await fixture(t);
  const budget = { used: 0, limit: 3 * page };
  const p = new CacheProvider(path, budget);
  const q = new CacheProvider(await fixture(t), budget);
  const first = await p.open("/one", "w");
  const second = await q.open("/two", "w");
  t.after(() => Promise.all([first.close(), second.close()]));
  const writes = await Promise.allSettled([first, second].map(async handle =>
    handle.write(Buffer.alloc(page * 2), 0, page * 2, 0)));
  assert.equal(writes.filter(o => o.status === "fulfilled").length, 1);
  assert.equal(writes.find(o => o.status === "rejected").reason.code, "ENOSPC");
  assert.throws(() => first.truncate(page * 4), { code: "ENOSPC" });
  await assert.rejects(p.mkdir("/full"), { code: "ENOSPC" });
  await q.unlink("/two");
  await p.mkdir("/space");
  assert.equal(budget.used, budget.limit);
});

test("pressure removes oldest inactive cache, expiry preserves active and unrelated entries", async t => {
  const path = await fixture(t);
  const pool = new CachePool(path, 2 * page, 4 * page, 60000);
  for (const [key, age] of [[a, 30000], [b, 10000]]) {
    const dir = `${path}/${key}-cache`;
    await mkdir(dir, { mode: 0o700 });
    await writeFile(`${dir}/entry`, "item");
    const when = new Date(Date.now() - age);
    await utimes(dir, when, when);
  }
  await writeFile(`${path}/unknown`, "preserve");
  await symlink(`${path}/unknown`, `${path}/${a}-installs`);
  await pool.acquire(c);
  await pool.acquire(b);
  assert.deepEqual((await readdir(path)).sort(), [`${a}-installs`, `${b}-cache`, "unknown"]);
  await assert.rejects(pool.acquire(a), { code: "ENOSPC" });
  await utimes(`${path}/${b}-cache`, new Date(0), new Date(0));
  await pool.prune();
  assert.ok((await readdir(path)).includes(`${b}-cache`));
  await pool.release(b);
  await utimes(`${path}/${b}-cache`, new Date(0), new Date(0));
  await pool.prune();
  assert.deepEqual((await readdir(path)).sort(), [`${a}-installs`, "unknown"]);
});
