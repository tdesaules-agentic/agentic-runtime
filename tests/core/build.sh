#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .build/core-lab
stage=$(mktemp -d .build/core-lab/build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
fetch() {
    local file=".build/core-lab/$1.tar.gz"
    if [[ ! -f $file ]]; then
        curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$2" -o "$stage/download"
        mv "$stage/download" "$file"
    fi
    printf '%s  %s\n' "$3" "$file" | sha256sum -c -
}
fetch core https://releases.herdr.dev/core/0.1.23/herdr-core-linux-x86_64.tar.gz \
    c2779a183d8dae5183e08a3492b7fcb24e95d5da26386428365a884a9c02066d
fetch pi https://github.com/earendil-works/pi/releases/download/v1.12.0/pi-linux-x64.tar.gz \
    993e539ef8b49a0b90e6ea2bf343521af1f340917e4bbeef66c30b71711a0966
fetch herd https://registry.npmjs.org/pi-herdsman/-/pi-herdsman-0.63.0.tgz \
    b7d68103727c12607922c60dd6712105da9add33e5c84fc83adb20f1cc31fadd
fetch tui https://github.com/followcat/hc-tui/releases/download/v0.1.68/hc-tui-0.1.68-x86_64-unknown-linux-musl.tar.gz \
    3c6c0b774e1c489eab4b4c87a69fac1b7f48fb3e54868da03a88d098af0ab263
fetch app https://releases.herdr.dev/app/0.1.21/herdr-app-linux-x86_64.tar.gz \
    bcd5055b2309268cdd9e7fa4b6ddfa3e3abc5c6ffb133dcbe61cea44a4a51d35
cp .build/core-lab/{core,pi,herd}.tar.gz tests/core/{pi,lab.mjs,inspect.mjs,placement.mjs,Containerfile} tests/probe.mjs "$stage/"
tar -xzf .build/core-lab/tui.tar.gz -C .build/core-lab ./hc-tui
tar -xzf .build/core-lab/core.tar.gz -C .build/core-lab herdr-core
tar -xzf .build/core-lab/app.tar.gz -C .build/core-lab
test "$(.build/core-lab/herdr-core --version)" = "hc 0.1.23"
test "$(.build/core-lab/hc-tui --version)" = "hc-tui 0.1.68"
test "$(.build/core-lab/herdr-app/herdr-app --version)" = "herdr-app 0.1.21"
podman build --network=none --format docker -t localhost/agentic-core:lab "$stage"
