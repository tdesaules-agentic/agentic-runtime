#!/usr/bin/env bash
# Exercise the exact Chief -> Lead admission path without credentials or network.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'if [[ -n ${cid:-} ]]; then podman rm -f "$cid" >/dev/null; fi; rm -rf "$tmp"' EXIT
cp probe.mjs "$tmp/"
cid=$(podman run -d --rm --pull=never --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges -v "$tmp/probe.mjs:/opt/pi/probe.mjs:ro,Z" "$1")
podman exec "$cid" timeout 30 sh -ec '
    until test -S ~/.config/herdr/herdr.sock; do sleep .2; done
    git init -q -b main /workspace/project
    git -C /workspace/project -c user.name=test -c user.email=test@example.invalid commit -qm initial --allow-empty
    mkdir -p ~/.local/share/pi-team'
herdr() { podman exec "$cid" herdr "$@"; }
workspace=$(herdr workspace create --cwd /workspace/project | jq -er .result.workspace.workspace_id)
chief=$(herdr workspace create --cwd /home/pi/.local/share/pi-team --env "PROBE_WORKSPACE=$workspace" |
    jq -er .result.root_pane.pane_id)
herdr agent start chief-probe --kind pi --pane "$chief" -- \
    --offline -e /opt/pi/probe.mjs --model probe/chief >/dev/null
herdr pane run "$chief" /chief
herdr pane wait-output "$chief" --match 'chief ·' --timeout 10000 >/dev/null
herdr agent prompt chief-probe 'Start the project Lead' >/dev/null
for _ in {1..100}; do
    if herdr agent list | jq -e --arg ws "$workspace" '
      any(.result.agents[]; .workspace_id == $ws and .agent == "pi"
        and .tokens.pi_herdsman_role == "lead" and .tokens.pi_herdsman_name == "Orchestrator Lead")
    ' >/dev/null; then
        exit 0
    fi
    sleep .3
done
herdr pane read "$chief" --lines 25 >&2
herdr agent list | jq '.result.agents[] | {pane_id,workspace_id,agent_status,tokens}' >&2
exit 1
