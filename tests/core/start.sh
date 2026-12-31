#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
[[ $(podman info --format '{{.Host.Security.Rootless}}') == true && -c /dev/kvm ]]
guest=$(realpath "${GUEST_DIR:-../gondolin-image/.build/guest}")
test -s "$guest/manifest.json"
lab=$(mktemp -d "$(realpath "${TMPDIR:-/tmp}")/hc-lab.XXXXXXXX")
echo "$lab"
trap 'rm -rf "$lab"' ERR
ssh-keygen -q -t ed25519 -N '' -f "$lab/id"
mkdir "$lab/server" "$lab/runtime" "$lab/skills"
printf 'fixture\n' > "$lab/skills/example"
cid=$(podman run -d --pull=never --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    --userns=keep-id:uid=1000,gid=1000 --user=1000:1000 --device=/dev/kvm \
    --memory=4g --cpus=4 --pids-limit=384 -e PI_GUEST_AUDIT=1 \
    -v "$lab/server:/run/agentic-ssh:Z" -v "$lab/runtime:/run/pi-herdsman/1000:Z" \
    -v "$lab/skills:/home/pi/.agents/skills:ro,Z" \
    -v /workspace -v /home/pi -v "$guest:/opt/guest:ro,z" \
    -p 127.0.0.1::2222 localhost/agentic-core:lab)
trap 'podman logs "$cid" >&2; podman rm -fv "$cid" >/dev/null; rm -rf "$lab"' ERR
echo "$cid" > "$lab/cid"
podman exec "$cid" timeout 20 sh -ec 'until test -s /tmp/pi-mission/sshd.pid; do sleep .2; done'
podman exec -i "$cid" sh -ec 'umask 077; cat > /run/agentic-ssh/authorized_keys' < "$lab/id.pub"
port=$(podman port "$cid" 2222/tcp)
printf 'core-lab ' > "$lab/known_hosts"
podman exec "$cid" cat /run/agentic-ssh/host_ed25519.pub >> "$lab/known_hosts"
cat > "$lab/ssh.conf" <<EOF
Host core-lab
  HostName 127.0.0.1
  Port ${port##*:}
  User pi
  IdentityFile "$lab/id"
  IdentitiesOnly yes
  IdentityAgent none
  HostKeyAlias core-lab
  StrictHostKeyChecking yes
  UserKnownHostsFile "$lab/known_hosts"
  BatchMode yes
  ForwardAgent no
EOF
ssh -F "$lab/ssh.conf" core-lab hc server status >&2
