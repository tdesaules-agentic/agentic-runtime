// Run in a disposable, offline KVM container with a short idle timeout.
import assert from "node:assert/strict";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { mkdir, readdir, symlink } from "node:fs/promises";
import { createHttpHooks } from "@earendil-works/gondolin";

const root = "/workspace/recovery";
await mkdir(root);
await symlink(root, "/workspace/alias");
function command(script, origin = root, cwd = root) {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: "/tmp/pi-mission/exec.sock", method: "POST" }, async res => {
      let output = "";
      for await (const chunk of res) output += chunk;
      ok({ status: res.statusCode, exit: res.trailers["exit-code"], output: output.trim() });
    });
    req.on("error", fail);
    req.end(JSON.stringify({ origin, cwd, argv: ["bash", "-ec", script] }));
  });
}
for (const [origin, cwd] of [["/workspace/alias", "/workspace/alias"], [root, "/workspace/other"],
  ["/workspace/recovery/../other", root], ["/home/pi", root]]) {
  assert.equal((await command("true", origin, cwd)).status, 502);
}
const boot = "cat /proc/sys/kernel/random/boot_id";
const [a, b] = await Promise.all([command(`touch /tmp/scratch durable; ${boot}`), command(boot)]);
assert.equal(a.exit, "0");
assert.match(a.output, /^[0-9a-f-]{36}$/);
assert.deepEqual(a, b);
const scratch = await command(`
  test ! -e /scratch
  test "$(stat -c %a /tmp)" = 1777
  test "$(stat -c %a /root)" = 700
  test "$(cat /sys/class/block/vda/size)" = 8388608
  test "$(cat /sys/devices/system/cpu/online)" = 0
  test "$(stat -c %d /tmp)" = "$(stat -c %d /)"
  test "$(stat -c %d /root)" = "$(stat -c %d /)"
  awk '$2=="/tmp" && $3=="ext4" && /nodev/ && /nosuid/ {ok=1} END {exit !ok}' /proc/mounts
  node -e 'console.log(process.version)'
  dd if=/dev/zero of=/tmp/beyond-ram bs=1M count=1100 conv=fsync
`);
assert.equal(scratch.exit, "0", scratch.output);
const disks = async () => (await readdir("/scratch")).filter(name => name.startsWith("gondolind-"));
assert.equal((await disks()).length, 1);
await delay(2500);
assert.deepEqual(await disks(), []);
const fresh = await command(`test -f durable; test ! -e /tmp/scratch; ${boot}`);
assert.equal(fresh.exit, "0");
assert.notEqual(fresh.output, a.output);
const { httpHooks } = createHttpHooks({ allowedHosts: ["*"], blockInternalRanges: true });
for (const ip of ["10.0.0.1", "127.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254",
  "::1", "fd00::1", "::ffff:127.0.0.1"]) {
  assert.equal(await httpHooks.isIpAllowed({ hostname: "public.example", ip }), false);
}
console.log("Guest reuse, expiry, recovery and internal IP checks passed");
