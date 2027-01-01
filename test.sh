#!/usr/bin/env bash
set -euo pipefail
image=${PI_IMAGE:-localhost/agentic-runtime:phase4}
podman run --rm -i --pull=never --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges -w /opt/pi/runtime "$image" node --input-type=module < "$(dirname "$0")/tests/cache-budget.mjs"
podman run --rm -i --pull=never --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges -w /opt/pi/runtime "$image" node --input-type=module < "$(dirname "$0")/tests/project.mjs"
podman run --rm -i --pull=never --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges -w /opt/pi/runtime "$image" node --input-type=module < "$(dirname "$0")/tests/github-auth.mjs"
podman run --rm --pull=never --network=none --cap-drop=ALL \
    --security-opt=no-new-privileges "$image" sh -ec '
        test "$(id -u)" = 1000
        test ! -w /opt/pi/node_modules
        test ! -e /run/podman/podman.sock
        test ! -s "$HOME/.pi/agent/auth.json" || test "$(cat "$HOME/.pi/agent/auth.json")" = "{}"
        test -w /workspace
        fd --version
        rg --version
        tar --version
        gzip --version
        herdr --version
        pi --version
        qemu-img --version
    '
echo '{"type":"get_commands"}' | podman run --rm -i --pull=never \
    --network=none --cap-drop=ALL --security-opt=no-new-privileges \
    "$image" pi --mode rpc --no-session |
    jq -es 'any(.[]; .command == "get_commands" and .success and
      ([.data.commands[].name] | contains(["herdsman", "fast-tui"])))'
bash "$(dirname "$0")/tests/coordinator.sh" "$image"
