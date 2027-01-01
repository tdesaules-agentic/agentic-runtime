#!/usr/bin/env bash
# Local acceptance on a host with KVM and at least 8 GiB available.
set -euo pipefail
cd "$(dirname "$0")/.."
guest=$(realpath "${GUEST_DIR:?supply a disposable guest directory}")
cid=$(podman run -d --rm --pull=never --device=/dev/kvm --read-only \
    --userns=keep-id:uid=1000,gid=1000 --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges --memory=8g --cpus=6 --pids-limit=512 \
    -v "$guest:/opt/guest:ro,Z" -v /scratch -v /home/pi -v /workspace \
    -e PI_GUEST_DISK_TMP=1 -e PI_GUEST_MEMORY_MIB=1024 -e PI_GUEST_CPUS=1 \
    -e PI_GUEST_LIMIT=6 "${PI_IMAGE:?supply a runtime image}")
trap 'podman rm -fv "$cid" >/dev/null' EXIT
podman exec "$cid" timeout 30 sh -ec 'until test -S /tmp/pi-mission/exec.sock; do sleep .2; done'
podman exec -i "$cid" timeout 150 node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { mkdir, readdir } from "node:fs/promises";
import { request } from "node:http";
const roots = Array.from({length: 7}, (_, i) => `/workspace/test${i}`);
await Promise.all(roots.map(path => mkdir(path)));
function command(cwd, script) {
  return new Promise((ok, fail) => {
    const req = request({socketPath: "/tmp/pi-mission/exec.sock", method: "POST"}, res => {
      let output = "";
      res.on("data", chunk => output += chunk);
      res.on("end", () => ok({ status: res.statusCode, exit: res.trailers["exit-code"], output }));
    });
    req.on("error", fail);
    req.end(JSON.stringify({cwd, origin: cwd, argv: ["bash", "-ec", script]}));
  });
}
const active = roots.slice(0, 6);
const boots = await Promise.all(active.map(async root => {
  const result = await command(root, `
    test "$(cat /sys/devices/system/cpu/online)" = 0
    test "$(cat /sys/class/block/vda/size)" = 8388608
    awk '/MemTotal/ {exit !($2 >= 900000 && $2 <= 1048576)}' /proc/meminfo
    test ! -e /scratch
    node -e 'require("node:fs").writeFileSync("/tmp/owner", process.cwd())'
    cat /proc/sys/kernel/random/boot_id`);
  assert.equal(result.exit, "0", result.output);
  return result.output.trim();
}));
assert.equal(new Set(boots).size, 6);
const denied = await command(roots[6], "exit 0");
assert.equal(denied.status, 502);
assert.match(denied.output, /Mission capacity reached/);
for (const root of active) {
  const result = await command(root, "cat /tmp/owner");
  assert.equal(result.output, root);
}
assert.equal((await readdir("/scratch")).filter(n => n.startsWith("gondolind-")).length, 6);
console.log(boots, (await command(roots[0], "node -v; npm -v; df -h /tmp /root")).output);
JS
podman exec "$cid" cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/pids.peak
