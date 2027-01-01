# Agentic runtime

Native Linux x86_64 runtime for rootless Podman. The separate
`tdesaules-agentic/gondolin-image` project owns the development toolchains
and guest kernel. No personal configuration or credentials belong in the image.

```sh
podman build --format docker -t localhost/agentic-runtime:phase4 .
bash test.sh
bash tests/mission.sh
```

The mission test requires KVM and a verified guest in `../gondolin-image/.build/guest`
(override with `GUEST_DIR`). It uses an offline model fixture to drive actual
Pi tools and a Herdsman delegation, then removes the execution socket to
check that failures cannot silently run commands in the container.

## One runtime, one guest per mission

The default command starts Herdr without booting a VM. Launch Pi from
`/workspace/<mission>` or a subdirectory. The first tool call creates a
krun guest from `/opt/guest`. Each guest sees only its own mission tree.
The Lead and its children share that guest via a container-local Unix socket.
Keep linked worktrees under the same mission directory. Use a separate
checkout in a sibling directory for an independent mission. Guest scratch
data expires after 30 minutes without tool calls or at container shutdown;
persist project changes in the workspace volume.
If present, `/home/pi/.agents/skills` is shared read-only with the guest.

The `pi` launcher explicitly loads the router even for agents launched with
`--no-extensions`. It redirects `read`, `write`, `edit`, `ls`, `find`, `grep`,
`bash` and user shell commands. Public HTTP, HTTPS and WebSocket traffic is
allowed. Gondolin blocks internal address ranges. Code in the guest can send
project data to public destinations. No arbitrary TCP or SSH mapping is enabled.

## Guest boundaries

The host can set `PI_GUEST_LIMIT` (4 active guests), `PI_GUEST_CPUS` (2),
`PI_GUEST_MEMORY_MIB` (1024) and `PI_GUEST_IDLE_SECONDS` (1800). Invalid
values stop startup. At capacity, new missions fail rather than running
locally. Each VM uses its own copy-on-write disk and scratch tmpfs; size the
outer cgroup and persistent workspace storage separately. For diagnostics
set `PI_GUEST_AUDIT=1` to log a per-boot UUID, mission, caller PID and tool
for each guest operation, without recording command arguments or results.
These fields correlate cooperating processes, not untrusted identities.

## Mission-local mise cache

Use `-v agentic-mise:/mission-cache:Z -e PI_GUEST_MISE_CACHE=1` with a
dedicated disk volume. A missing or memory-backed mount blocks startup.
The controller selects two private directories by canonical mission root,
host-side GitHub binding and verified rootfs checksum. Linked worktrees
share the mission. Changing the binding or guest image starts a cold cache.
Use a new mission root when repurposing an unbound workspace.

Only the mise installs and cache directories persist. The image supplies
system tools from `/opt/mise`. Trust decisions, configuration, downloads in
progress and user state remain ephemeral. Cached executables are writable
by their mission and must never be executed by the coordinator. Never put
secrets in this volume. Only one controller may use the volume at a time.
The normal KVM test covers expiry and
container recreation. With a mise guest, run `tests/mise-cache.sh` via Bash
with `PI_IMAGE`, `GUEST_DIR` and `MISE_PROBE=1` to also download fd once
and execute it again after restarting without network access.

The installs and metadata mounts share a logical quota (`PI_CACHE_MIB`,
4096 MiB by default, 8192 maximum). Files are charged by logical size in
4 KiB blocks, with a minimum block per entry. Over-budget writes fail.
Monitor actual storage separately: filesystem overhead, workspaces and the
VM disk are outside this accounting. Each active VM reserves its quota
within `PI_CACHE_TOTAL_MIB` (24576). At startup, daily and before admission,
the controller removes inactive caches older than `PI_CACHE_DAYS` (30),
oversized inactive caches and older idle entries that no longer fit.
Active caches are never eviction candidates. A smaller global budget can
limit concurrent VM admission.

## Persistent issue worktrees

From the primary mission checkout inside Gondolin, inspect the sanitized
GitHub or GitLab.com origin and registered worktrees. After checking issue
ownership, existing PRs and the target, fetch before opening a topic:

```sh
node /opt/agentic/project.mjs inspect
git fetch origin
node /opt/agentic/project.mjs open 42 feat/demo origin/main
```

The resulting `feat/42-demo` checkout at `.worktrees/42` is private to the
mission, excluded locally and reused without resetting changes after a restart.
Other branch conventions and pre-existing unregistered topics require manual
reconciliation. Discovery grants no permissions. GitLab authentication is not
supplied by the GitHub App. Remove verified worktrees with `git worktree remove`
only after acceptance and the applicable cleanup authorization.

## Host-controlled GitHub access

Set `PI_GITHUB_MISSIONS` to a JSON object such as
`{"demo":{"project":"example/demo","access":"read"}}`. The host replaces
`/tmp/pi-mission/github-demo.json` atomically in tmpfs with the same project
and access fields plus a short-lived installation `token`. The real credential
never goes into a guest. Replacing the token needs no restart. Unlisted
missions have public access only; changing a Git remote never grants access.

`read` authenticates smart HTTPS fetches and repository REST reads. `write`
also authenticates Git push, issue and PR creation, comments, merge with
a full head SHA and issue closure. Use repository branch protection for
branch-level restrictions. GitHub GraphQL is not authenticated. The old
single-project secret and `PI_GITHUB_PROJECT` are superseded by the map.

Mount `/opt/preferences` read-only with `AGENTS.md`, `fast-tui.json`,
`themes/nord.json` and `herdr.toml` to apply the dashboard preferences.
Persist `/home/pi` in a dedicated named volume and use `pi auth login openai
--no-browser` within the container for its independent login.

Pi and its extensions, Herdr coordination, project discovery and
container-side Git operations still execute in Podman. This is not a sandbox
for arbitrary extensions or manual shell commands entered outside Pi.
Do not mount the host home, credentials or container engine socket.

## Native Herdr client

Mount a dedicated directory read-only at `/run/agentic-ssh` to start the
unprivileged OpenSSH server with Herdr. Supply `host_ed25519` (mode 0600)
and `authorized_keys` owned by the runtime user. Publish only
`127.0.0.1:2222:2222`. Pin the host public key and use a separate client
identity with `herdr --remote agentic`. Passwords and forwarding are disabled.
Without that mount, the runtime does not start SSH.

Node is pinned to the upstream x86_64 binary because the Fedora Node 24 build
crashed on interactive startup with this extension set. Update the SHA-256
alongside the Node and Herdr version pins and rerun the mission test.

## Distribution

On selected pushes, `development` builds the Linux AMD64 runtime and boots
the pinned Gondolin companion under rootless KVM. The qualified artifact
contains the OCI archive, build and test receipts and mission results for
seven days. Branch runs do not publish.

Dispatch `release` on `main` to prepare an annotated version tag. The tag
run qualifies its own archive, publishes the tested manifest to
`ghcr.io/tdesaules-agentic/agentic-runtime` and attaches evidence to the
GitHub Release. Use the digest in `release-evidence.json`. If a tag attempt
needs fresh qualification, rerun all jobs so their attempt IDs match.

Load the verified archive into rootless Podman and use its image ID with
the extracted guest candidate on a disposable SELinux enforcing KVM host:

```sh
PI_IMAGE="$RUNTIME_ID" bash test.sh
PI_IMAGE="$RUNTIME_ID" GUEST_DIR="$GUEST_DIR" bash tests/mission.sh
```

Maintenance uses `BOT_APP_ID` and `BOT_APP_PRIVATE_KEY` on main.
