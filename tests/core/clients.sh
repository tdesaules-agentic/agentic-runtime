#!/usr/bin/env bash
set -euo pipefail
lab=${1:?private lab directory required}
test -s "$lab/cid"
test -s "$lab/ssh.conf"
umask 077
mkdir -p "$lab/client/bin" "$lab/run"
cp .build/core-lab/herdr-core "$lab/client/bin/hc"
cp .build/core-lab/{hc-tui,herdr-app/herdr-app} "$lab/client/bin/"
ln -s hc "$lab/client/bin/herdr-core"
cat > "$lab/client/bin/ssh" <<'EOF'
#!/bin/sh
exec /usr/bin/ssh -F "$LAB/ssh.conf" "$@"
EOF
chmod 700 "$lab/client/bin/ssh"
# No host auth, user bus, display, shell profiles or SSH agent in this client.
exec env -i HOME="$lab/client" LAB="$lab" LANG=C.UTF-8 TERM=xterm-256color \
    PATH="$lab/client/bin:$PATH" XDG_RUNTIME_DIR="$lab/run" \
    XDG_CONFIG_HOME="$lab/client/.config" HERDR_APP_HOME="$lab/app" \
    timeout 90 xvfb-run -a -e "$lab/x.log" python3 tests/core/clients.py
