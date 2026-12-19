#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image=${PI_IMAGE:-localhost/pi-container:phase4}
guest=$(realpath "${GUEST_DIR:-../gondolin-image/.build/guest}")
test -s "$guest/manifest.json"
tmp=$(mktemp -d)
trap 'if [[ -n ${cid:-} ]]; then podman rm -f "$cid" >/dev/null; fi; rm -rf "$tmp"' EXIT
cp tests/probe.mjs "$tmp/"
mkdir "$tmp/skills"
echo "read-only skill" > "$tmp/skills/sample"
cid=$(podman run -d --rm --pull=never --device=/dev/kvm --cap-drop=ALL \
    --security-opt=no-new-privileges --memory=4g --pids-limit=256 \
    -v "$guest:/opt/guest:ro,Z" -v "$tmp/probe.mjs:/opt/pi/probe.mjs:ro,Z" \
    -v "$tmp/skills:/home/pi/.agents/skills:ro,Z" -e CONTAINER_MARKER=container "$image")
podman exec "$cid" timeout 30 sh -c 'until test -S /home/pi/.config/herdr/herdr.sock; do sleep .2; done'
podman exec "$cid" herdr status server
podman exec "$cid" pi --offline --mode json --no-session -e /opt/pi/probe.mjs \
    --model probe/local --tools bash,read,write,edit,ls,grep,find -p probe > "$tmp/events"
jq -es '
  [.[] | select(.type=="tool_execution_end")] as $calls |
  ($calls | length == 8 and all(.isError == false)) and
  ([$calls[].result.content[0].text] |
    (.[0] | contains("7.3.8")) and (.[3] | contains("updated")) and
    (.[4] | contains("a file.txt")) and (.[5] | contains("a file.txt")) and
    (.[6] | contains("updated")))
' "$tmp/events" || { jq -c 'select(.type=="tool_execution_end")' "$tmp/events"; exit 1; }
podman exec "$cid" sh -ec 'test ! -e /tmp/guest-only; test "$(cat shared.txt)" = shared'

# A separate Pi process with extension discovery disabled, as for restricted
# agents, must see the same guest and cannot write to the skill catalog.
rpc() {
    podman exec -i "$cid" node --input-type=module - "$1" <<'JS'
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

podman exec -i "$cid" sh -ec 'mkdir -p ~/.pi/agent/agents; cat > ~/.pi/agent/agents/guest-reader.md' <<'EOF'
---
name: guest-reader
description: Read the guest marker.
model: probe/worker
tools: [read]
noExtensions: true
extensions: [/opt/pi/probe.mjs]
noSkills: true
---
Read only the marker.
EOF
herdr() { podman exec "$cid" herdr "$@"; }
pane=$(herdr workspace create --cwd /workspace | jq -r .result.root_pane.pane_id)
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
podman exec "$cid" sh -ec 'test "$(grep -rl GUEST_READ_OK ~/.pi/agent/sessions | wc -l)" -ge 2'

# Worktrees must resolve under /workspace on both sides of the boundary.
podman exec "$cid" sh -ec '
    git add shared.txt
    git -c user.name=test -c user.email=test@example.invalid commit -qm test
    git worktree add -q -b review /workspace/review'
rpc 'git -C /workspace/review branch --show-current' |
    jq -e '.success and .data.exitCode==0 and (.data.output|contains("review"))'
podman exec "$cid" rm /tmp/pi-mission/exec.sock
rpc 'touch /tmp/unsafe-fallback' | jq -e '.success == false'
podman exec "$cid" test ! -e /tmp/unsafe-fallback
podman exec "$cid" pi --offline --mode json --no-session -e /opt/pi/probe.mjs \
    --model probe/local --tools bash,read,write,edit,ls,grep,find -p probe |
    jq -es '[.[] | select(.type=="tool_execution_end")] | length == 8 and all(.isError)'
podman exec "$cid" test ! -e /tmp/guest-only
