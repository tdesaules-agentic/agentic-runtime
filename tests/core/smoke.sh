#!/usr/bin/env bash
# Only synthetic accounts and a private workspace. Never attach to a user's Core.
set -euo pipefail
cd "$(dirname "$0")/../.."
empty=$(mktemp)
trap 'rm -f "$empty"' EXIT
if output=$(podman run --rm --pull=never --network=none --cap-drop=ALL --read-only \
    --security-opt=no-new-privileges -v "$empty:/opt/pi/runtime/tools.mjs:ro,Z" \
    localhost/agentic-core:lab /usr/local/bin/pi --version 2>&1); then
    echo "Missing router did not block the ordinary launcher" >&2
    exit 1
fi
grep -Fq 'Gondolin router unavailable' <<< "$output"
rm -f "$empty"
lab=$(bash tests/core/start.sh)
cid=$(cat "$lab/cid")
cleanup() {
    local status=$?
    if ((status)); then
        podman logs "$cid" 2>&1 | tail -18 >&2
        remote hc read lead --lines 32 >&2 || true
        podman exec "$cid" sh -c 'grep -rh "\"isError\":true" ~/.pi/agent/sessions | tail -5 | cut -c1-500' >&2 || true
    fi
    podman rm -fv "$cid" >/dev/null
    rm -rf "$lab"
}
trap cleanup EXIT
remote() { ssh -F "$lab/ssh.conf" core-lab "$@"; }
podman exec "$cid" sh -ec 'test ! -S ~/.config/herdr/herdr.sock && test -s /tmp/pi-mission/sshd.pid'
if [[ -n ${CORE_PROFILES:-} ]]; then
    # Pass only known definitions, never a Pi home or an authentication file.
    for file in coordinators/{_shared,chief,managers/manager,leads/managed-lead}.md \
                agents/{architect,developer,reviewer}.md; do
        test -f "$CORE_PROFILES/$file" && test ! -L "$CORE_PROFILES/$file" || exit 1
        podman exec -i "$cid" node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
const file = process.argv[1];
const name = basename(file, ".md");
const model = name === "managed-lead" ? "assigned" : name;
const body = readFileSync(0, "utf8")
  .replace(/^model: .+$/m, `model: probe/${model}`)
  .replace(/^extensions: \[\/opt\/pi\/runtime\/tools.mjs\]$/m,
           "extensions: [/opt/pi/runtime/tools.mjs, /opt/pi/probe.mjs]");
if (!["chief", "_shared"].includes(name) &&
    (!body.includes(`model: probe/${model}`) || !body.includes("/opt/pi/probe.mjs"))) {
  throw Error(`Missing synthetic launch settings for ${name}`);
}
writeFileSync(process.env.HOME + "/.pi/agent/" + file, body);
' "$file" < "$CORE_PROFILES/$file"
    done
    if [[ ${CORE_FAILOVER:-0} == 1 ]]; then
        podman exec -i "$cid" node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const settings = JSON.parse(readFileSync(0, "utf8"));
assert.deepEqual(settings, {
  allowAgentModelOverrides: true, allowedAgentModels: ["openai/gpt-6.2-sol"],
});
const path = process.env.HOME + "/.pi/agent/pi-herdsman/config.json";
const config = JSON.parse(readFileSync(path, "utf8"));
writeFileSync(path, JSON.stringify({...config, ...settings, allowedAgentModels: ["probe/sol"]}));
writeFileSync("/tmp/probe-failover", "on");
' < "$CORE_PROFILES/delegation.json"
    fi
elif [[ ${CORE_FAILOVER:-0} == 1 ]]; then
    echo "CORE_FAILOVER requires CORE_PROFILES" >&2
    exit 1
fi
if [[ ${CLIENTS:-0} == 1 ]]; then
    bash tests/core/clients.sh "$lab"
fi
run_tools() {
    podman exec -w "/workspace/$1" "$cid" /opt/pi/pi --offline --no-extensions \
        --no-builtin-tools --no-mcp -e /opt/pi/runtime/tools.mjs -e /opt/pi/probe.mjs \
        --model probe/local --no-session --mode json -p probe |
        jq -es --argjson fail "$2" '
          [.[] | select(.type=="tool_execution_end")] as $calls |
          ($calls | length == 8 and all(.isError == $fail)) and
          ($fail or ($calls[3].result.content[0].text == "updated"))'
}
run_tools alpha false &
first=$!
run_tools beta false
wait "$first"
podman exec -i -w /workspace/alpha "$cid" node --input-type=module <<'JS'
import { request } from "node:http";
import assert from "node:assert/strict";
const cwd = process.cwd();
const req = request({socketPath: "/tmp/pi-mission/exec.sock", method: "POST"}, res => {
  res.resume();
  res.on("end", () => {
    assert.equal(res.statusCode, 200);
    assert.equal(res.trailers["exit-code"], "0");
  });
});
req.end(JSON.stringify({cwd, origin: cwd, argv: ["bash", "-ec", `
  test ! -e /workspace/beta
  test ! -e /run/agentic-ssh/host_ed25519
  test ! -e /tmp/pi-mission/exec.sock
  test ! -e /run/podman/podman.sock
  test "$(cat /home/pi/.agents/skills/example)" = fixture
  if touch /home/pi/.agents/skills/write; then exit 1; fi`]}));
JS
remote hc run --bg --name lead --cwd /workspace/alpha -- /usr/local/bin/pi --approve
remote hc wait lead --timeout 15 >/dev/null
remote hc read lead --lines 60 | grep -F 'Core ordinary Lead binding verified.'
remote hc send lead probe --wait --timeout 20 >/dev/null
podman exec "$cid" timeout 45 sh -ec '
  until grep -r "\"model\":\"child\"" ~/.pi/agent/sessions | grep -q GUEST_READ_OK &&
        grep -r "\"model\":\"worker\"" ~/.pi/agent/sessions | grep -q GUEST_READ_OK &&
        hc read lead --lines 80 | grep -q "guest-reader completed"; do sleep .3; done'
podman logs "$cid" 2>&1 | jq -Rse '
  [split("\n")[] | fromjson? | select(.event=="guest.exec")] as $ops |
  ($ops | map(.guest) | unique | length) == 2 and
  ($ops | group_by(.mission) | all(map(.guest)|unique|length == 1)) and
  ($ops | map(select(.mission=="/workspace/alpha" and .tool=="read") | .caller) | unique | length) >= 3'
remote hc send lead /chief --wait --timeout 8 >/dev/null
remote hc read lead --lines 60 | grep -F 'Chief mode active.'
remote hc send lead /lab-schema --wait --timeout 8 >/dev/null
podman exec "$cid" timeout 8 sh -ec 'until test -s /tmp/core-role.json; do sleep .2; done'
role=$(podman exec "$cid" cat /tmp/core-role.json)
printf 'Chief start_coordinator role schema: %s\n' "$role"
if jq -e '.const == "manager"' <<< "$role" >/dev/null; then
    echo "Chief dispatches a project Manager."
else
    echo "Unrecognized Core schema: repeat the direct Lead qualification." >&2
    exit 1
fi
remote hc send lead dispatch --wait --timeout 40 >/dev/null
writer=developer
if [[ ${CORE_FAILOVER:-0} == 1 ]]; then writer=sol; fi
podman exec "$cid" timeout 60 sh -ec '
  for model in assigned architect "$1" reviewer; do
    until grep -r "\"model\":\"$model\"" ~/.pi/agent/sessions | grep -q GUEST_READ_OK; do sleep .3; done
  done
  if [ "$1" = sol ]; then
    grep -r "\"model\":\"developer\"" ~/.pi/agent/sessions | grep -q RETRY_EXHAUSTED_NO_WRITES
    if grep -r "\"model\":\"developer\"" ~/.pi/agent/sessions | grep -q "\"type\":\"toolCall\""; then exit 1; fi
  fi' smoke "$writer"
echo "Verified Architect → $writer → Reviewer in the assigned worktree"
podman exec "$cid" sh -ec '
  set -- /workspace/alpha/.worktrees/*
  test "$#" -eq 1
  test "$(git -C "$1" branch --show-current)" = feat/20-lab
  test "$(cat "$1/proof.txt")" = updated
  test ! -e /workspace/alpha/proof.txt
  test ! -e ~/.pi/agent/pi-herdsman/worktrees
  test ! -e /tmp/guest-only'
podman exec "$cid" rm /tmp/pi-mission/exec.sock
run_tools alpha true
podman exec "$cid" sh -ec 'test ! -e /tmp/guest-only
    test ! -s ~/.pi/agent/auth.json || test "$(cat ~/.pi/agent/auth.json)" = "{}"'
echo "Core lab checks passed; migration is not authorized by this result."
