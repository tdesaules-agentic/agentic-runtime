#!/usr/bin/env bash
# Guest variables expand only after the request reaches the VM.
# shellcheck disable=SC2016
# Rootless KVM acceptance. Only the optional fd download needs public HTTPS.
set -euo pipefail
cd "$(dirname "$0")/.."
image=${PI_IMAGE:?supply a runtime image}
guest=$(realpath "${GUEST_DIR:?supply a disposable guest directory}")
volume=$(podman volume create "mise-test-$(cat /proc/sys/kernel/random/uuid)")
cleanup() {
    if [[ -n ${cid:-} ]]; then
        podman rm -fv "$cid" >/dev/null || true
    fi
    podman volume rm "$volume" >/dev/null
}
trap cleanup EXIT
start() {
    cid=$(podman run -d --rm --pull=never --device=/dev/kvm --read-only \
        --userns=keep-id:uid=1000,gid=1000 --cap-drop=ALL --network="$1" \
        --security-opt=no-new-privileges --memory=4g --pids-limit=512 \
        -v "$guest:/opt/guest:ro,Z" -v "$volume:/mission-cache:Z" -v /workspace -v /home/pi \
        -e PI_GUEST_MISE_CACHE=1 -e PI_GUEST_CPUS=1 -e PI_GUEST_MEMORY_MIB=1024 \
        -e PI_CACHE_MIB=16 -e PI_CACHE_TOTAL_MIB=32 \
        -e PI_GUEST_IDLE_SECONDS=2 -e "PI_GITHUB_MISSIONS=${2:-}" "$image")
    podman exec "$cid" timeout 20 sh -ec '
        until test -S /tmp/pi-mission/exec.sock; do sleep .2; done
        mkdir /workspace/a /workspace/b /workspace/a/sub'
}
run() {
    podman exec -i "$cid" timeout 90 node --input-type=module - "$1" "$2" <<'JS'
import { request } from "node:http";
import assert from "node:assert/strict";
const cwd = "/workspace/" + process.argv[2];
const req = request({socketPath: "/tmp/pi-mission/exec.sock", method: "POST"}, res => {
  res.pipe(process.stdout, {end: false});
  res.on("end", () => {
    assert.equal(res.statusCode, 200);
    assert.equal(res.trailers["exit-code"], "0");
  });
});
req.end(JSON.stringify({cwd, origin: cwd, argv: ["bash", "-ec", process.argv[3]]}));
JS
}
if [[ ${MISE_PROBE:-0} == 1 ]]; then
    start bridge '{}'
    run a 'mise install fd@10.5.2'
else
    start none '{}'
fi
boot=$(run a '
    test ! -e /mission-cache
    test "$MISE_PARANOID" = 1
    echo installed > "$MISE_DATA_DIR/installs/marker"
    echo cached > "$MISE_CACHE_DIR/marker"
    mkdir -p "$MISE_STATE_DIR"
    touch "$MISE_STATE_DIR/ephemeral"
    cat /proc/sys/kernel/random/boot_id')
run a/sub 'test "$(cat "$MISE_DATA_DIR/installs/marker")" = installed'
run a '
    if dd if=/dev/zero of="$MISE_CACHE_DIR/full" bs=1M count=17 2>/dev/null; then exit 1; fi
    test "$(stat -c %s "$MISE_CACHE_DIR/full")" -le 16777216
    rm "$MISE_CACHE_DIR/full"
    echo recovered > "$MISE_CACHE_DIR/after-full"'
run b 'test ! -e "$MISE_DATA_DIR/installs/marker"; test ! -e "$MISE_CACHE_DIR/marker"'
sleep 3
check='test "$(cat "$MISE_DATA_DIR/installs/marker")" = installed
       test "$(cat "$MISE_CACHE_DIR/marker")" = cached
       test ! -e "$MISE_STATE_DIR/ephemeral"'
fresh=$(run a "$check; cat /proc/sys/kernel/random/boot_id")
test "$boot" != "$fresh"
podman rm -fv "$cid" >/dev/null
cid=
start none '{}'
run a "$check"
if [[ ${MISE_PROBE:-0} == 1 ]]; then
    run a 'test "$(MISE_OFFLINE=1 mise exec fd@10.5.2 -- fd --version)" = "fd 10.5.2"'
    run b 'test ! -e "$MISE_DATA_DIR/installs/fd"'
fi
podman rm -fv "$cid" >/dev/null
cid=
start none '{"a":{"project":"fixture/other","access":"read"}}'
run a 'test ! -e "$MISE_DATA_DIR/installs/marker"; test ! -e "$MISE_CACHE_DIR/marker"'
echo "Cache survived expiry and offline recreation; mission, binding and state checks passed."
