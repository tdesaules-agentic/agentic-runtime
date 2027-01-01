#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image=${PI_IMAGE:-localhost/agentic-runtime:phase4}
guest=$(realpath "${GUEST_DIR:-../gondolin-image/.build/guest}")
test -s "$guest/manifest.json"
tmp=$(mktemp -d)
cleanup() {
    local status=$?
    if [[ -n ${cid:-} ]]; then
        if (( status != 0 )); then
            podman logs "$cid" 2>&1 |
                grep -E '^Gondolin krun ready:|^Guest cleanup:|^\[qemu\] ' |
                tail -60 >&2 || true
            podman exec "$cid" cat /sys/fs/cgroup/memory.events /sys/fs/cgroup/pids.events >&2 || true
        fi
        podman rm -f "$cid" >/dev/null || true
    fi
    rm -rf "$tmp"
}
trap cleanup EXIT
cp tests/probe.mjs "$tmp/"
mkdir "$tmp/skills"
echo "read-only skill" > "$tmp/skills/sample"
cid=$(podman run -d --rm --pull=never --device=/dev/kvm --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges --memory=4g --pids-limit=256 \
    -v "$guest:/opt/guest:ro,Z" -v "$tmp/probe.mjs:/opt/pi/probe.mjs:ro,Z" \
    -v "$tmp/skills:/home/pi/.agents/skills:ro,Z" -e CONTAINER_MARKER=container \
    -e PI_GUEST_AUDIT=1 -e PI_GUEST_LIMIT=2 -e RUST_BACKTRACE=1 \
    -e 'PI_GITHUB_MISSIONS={"chez-moi":{"project":"example/demo","access":"read"}}' "$image")
podman exec "$cid" timeout 30 sh -c 'until test -S /home/pi/.config/herdr/herdr.sock; do sleep .2; done'
podman exec "$cid" herdr status server --json | jq -e '.running and .capabilities.detached_server_daemon'
podman exec "$cid" sh -ec '
    mkdir /workspace/chez-moi /workspace/lab /workspace/third
    echo synthetic > /tmp/pi-mission/github-chez-moi.json'
test "$(podman logs "$cid" 2>&1 | grep -c 'Gondolin krun ready:' || true)" = 0
podman exec -w /workspace/chez-moi "$cid" pi --offline --mode json --no-session -e /opt/pi/probe.mjs \
    --model probe/local --tools bash,read,write,edit,ls,grep,find -p probe > "$tmp/events"
jq -es '
  [.[] | select(.type=="tool_execution_end")] as $calls |
  ($calls | length == 8 and all(.isError == false)) and
  ([$calls[].result.content[0].text] |
    (.[0] | contains("7.3.8")) and (.[3] | contains("updated")) and
    (.[4] | contains("a file.txt")) and (.[5] | contains("a file.txt")) and
    (.[6] | contains("updated")))
' "$tmp/events" || { jq -c 'select(.type=="tool_execution_end")' "$tmp/events"; exit 1; }
podman exec "$cid" sh -ec 'test ! -e /tmp/guest-only; test "$(cat /workspace/chez-moi/shared.txt)" = shared'

# A separate Pi process with extension discovery disabled, as for restricted
# agents, must see the same guest and cannot write to the skill catalog.
rpc() {
    podman exec -i -w "/workspace/${2:-chez-moi}" "$cid" node --input-type=module - "$1" <<'JS'
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const pi = spawn("pi", ["--offline", "--no-extensions", "--mode", "rpc", "--no-session"]);
const timer = setTimeout(() => pi.kill(), 15000);
pi.stdin.write(JSON.stringify({ type: "bash", command: process.argv[2] }) + "\n");
for await (const line of createInterface({ input: pi.stdout })) {
  const msg = JSON.parse(line);
  if (msg.type === "response") {
    console.log(JSON.stringify(msg));
    break;
  }
}
clearTimeout(timer);
pi.kill();
JS
}
rpc 'cat "/tmp/guest-only/a file.txt"; cat /home/pi/.agents/skills/sample; ! touch /home/pi/.agents/skills/x' |
    jq -e '.success and .data.exitCode==0 and (.data.output|contains("updatedread-only skill"))'
# Report the failed isolation boundary without printing credential values.
check_isolation() {
    rpc "$2" "$1" | jq -e --arg mission "$1" '
      if .success and .data.exitCode == 0 then true
      else error("\($mission): \(.error // .data.output // "no RPC result")") end'
}
check_isolation lab '
    if printenv GH_TOKEN >/dev/null; then echo "unexpected GitHub access"; exit 1; fi
    test ! -e /tmp/guest-only || { echo "shared guest overlay"; exit 1; }
    test ! -e /workspace/chez-moi || { echo "visible sibling workspace"; exit 1; }
    touch /tmp/lab-only'
check_isolation chez-moi '
    printenv GH_TOKEN >/dev/null || { echo "missing GitHub placeholder"; exit 1; }
    test ! -e /tmp/lab-only || { echo "shared lab overlay"; exit 1; }
    test ! -e /workspace/lab || { echo "visible lab workspace"; exit 1; }'
test "$(podman logs "$cid" 2>&1 | grep -c 'Gondolin krun ready:')" = 2
rpc 'touch /tmp/overflow' third | jq -e '(.success == false) and (.error | contains("capacity"))'
podman exec "$cid" test ! -e /tmp/overflow
check_isolation lab '
    set -e
    test ! -e /home/pi/.pi/agent/auth.json
    test ! -e /tmp/pi-mission/exec.sock
    test ! -e /run/podman/podman.sock
    test ! -e /run/secrets/pi-github
    test ! -e /home/pi/.local/share/gopass
    test ! -e /tmp/pi-mission/github-chez-moi.json'
check_isolation chez-moi 'test ! -e /tmp/pi-mission/github-chez-moi.json'

podman exec "$cid" sh -ec 'mkdir -p ~/.pi/agent/pi-herdsman
    printf "%s\n" "{\"maxAgentDepth\":2}" > ~/.pi/agent/pi-herdsman/config.json'
podman exec -i "$cid" sh -ec 'mkdir -p ~/.pi/agent/agents; cat > ~/.pi/agent/agents/guest-reader.md' <<'EOF'
---
name: guest-reader
description: Read the guest marker.
model: probe/worker
agents: [guest-child]
tools: [read]
noExtensions: true
extensions: [/opt/pi/probe.mjs]
noSkills: true
---
Read the marker, then delegate a second read.
EOF
podman exec -i "$cid" sh -ec 'cat > ~/.pi/agent/agents/guest-child.md' <<'EOF'
---
name: guest-child
description: Nested read-only guest probe.
model: probe/child
agents: []
tools: [read]
noExtensions: true
extensions: [/opt/pi/probe.mjs]
noSkills: true
---
Read only the marker.
EOF
herdr() { podman exec "$cid" herdr "$@"; }
pane=$(herdr workspace create --cwd /workspace/chez-moi | jq -r .result.root_pane.pane_id)
herdr agent start lead --kind pi --pane "$pane" --timeout 15000 -- \
    --offline -e /opt/pi/probe.mjs --model probe/lead >/dev/null || {
    herdr pane read "$pane" --lines 40
    exit 1
}
herdr agent prompt lead 'Run the guest reader' >/dev/null
herdr pane wait-output "$pane" --match 'guest-reader completed' --timeout 30000 >/dev/null || {
    herdr pane read "$pane" --lines 60
    exit 1
}
podman exec "$cid" timeout 20 sh -ec '
    until grep -r "\"model\":\"child\"" ~/.pi/agent/sessions | grep -q GUEST_READ_OK; do sleep .2; done'
podman logs "$cid" 2>&1 | jq -Rse '
  [split("\n")[] | fromjson? | select(.event == "guest.exec")] as $calls |
  ($calls | map(.guest) | unique | length) == 2 and
  ($calls | group_by(.mission) | length) == 2 and
  ($calls | group_by(.mission) | all(map(.guest) | unique | length == 1)) and
  ($calls | map(.tool) | unique) == ["bash","edit","find","grep","ls","read","write"] and
  ($calls | map(select(.tool=="read" and .mission=="/workspace/chez-moi") | .caller)
    | unique | length) >= 3'

# Worktrees must resolve under /workspace on both sides of the boundary.
podman exec "$cid" sh -ec '
    cd /workspace/chez-moi
    git add shared.txt
    git -c user.name=test -c user.email=test@example.invalid commit -qm test
    git worktree add -q -b review /workspace/chez-moi/review'
rpc 'git -C /workspace/chez-moi/review branch --show-current' |
    jq -e '.success and .data.exitCode==0 and (.data.output|contains("review"))'
# Expand Git command substitutions in the guest, not on the host.
# shellcheck disable=SC2016
check_isolation chez-moi '
    set -eo pipefail
    git remote add origin https://github.com/example/demo.git
    git update-ref refs/remotes/origin/main HEAD
    node /opt/agentic/project.mjs open 42 feat/demo origin/main | grep -q "\"reused\":false"
    node /opt/agentic/project.mjs open 42 feat/demo origin/main | grep -q "\"reused\":true"
    if node /opt/agentic/project.mjs open 42 fix/other origin/main; then exit 1; fi
    test "$(git -C .worktrees/42 branch --show-current)" = feat/42-demo
    test -z "$(git status --porcelain -- .worktrees)"
    ! touch /opt/agentic/guest-write'
podman exec "$cid" test -e /workspace/chez-moi/.worktrees/42/.git
podman exec "$cid" rm /tmp/pi-mission/exec.sock
rpc 'touch /tmp/unsafe-fallback' | jq -e '.success == false'
podman exec "$cid" test ! -e /tmp/unsafe-fallback
podman exec -w /workspace/chez-moi "$cid" pi --offline --mode json --no-session -e /opt/pi/probe.mjs \
    --model probe/local --tools bash,read,write,edit,ls,grep,find -p probe |
    jq -es '[.[] | select(.type=="tool_execution_end")] | length == 8 and all(.isError)'
podman exec "$cid" test ! -e /tmp/guest-only
podman rm -f "$cid" >/dev/null
cid=$(podman run -d --rm --pull=never --network=none --device=/dev/kvm --cap-drop=ALL \
    --security-opt=no-new-privileges -e PI_GUEST_IDLE_SECONDS=2 \
    -v "$guest:/opt/guest:ro,Z" "$image")
podman exec "$cid" timeout 30 sh -c 'until test -S /tmp/pi-mission/exec.sock; do sleep .2; done'
podman exec -i -w /opt/pi "$cid" node --input-type=module < tests/recovery.mjs
podman rm -f "$cid" >/dev/null
cid=
PI_IMAGE="$image" GUEST_DIR="$guest" bash tests/mise-cache.sh
