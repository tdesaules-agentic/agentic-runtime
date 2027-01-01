#!/usr/bin/env bash
set -euo pipefail
image=${PI_IMAGE:-localhost/agentic-runtime:phase4}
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
        mise --version
        for tool in node npm fd rg herdr pi-native; do
            case "$(readlink -f "$(command -v "$tool")")" in
                /opt/mise/installs/*) test ! -w "$(command -v "$tool")" ;;
                *) echo "Unexpected source: $tool" >&2; exit 1 ;;
            esac
        done
        test "$(command -v pi)" = /usr/local/bin/pi
        test "$MISE_PARANOID" = 1
        (
            cd "$(mktemp -d)"
            printf "[env]\nUNREVIEWED = \"yes\"\n" > mise.toml
            if MISE_OFFLINE=1 mise exec -- true 2>error; then exit 1; fi
            grep -q "not trusted" error
        )
        test "$(pi --version)" = "$(node -p "require(\"/opt/pi/node_modules/@earendil-works/pi-coding-agent/package.json\").version")"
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
