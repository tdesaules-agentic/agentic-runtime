# Pi container

Native Linux x86_64 runtime for rootless Podman. The separate
`tdesaules-agentic/gondolin-image` project owns the development toolchains
and guest kernel. No personal configuration or credentials belong in the image.

```sh
podman build --format docker -t localhost/pi-container:phase4 .
bash test.sh
bash tests/mission.sh
```

The mission test requires KVM and a verified guest in `../gondolin-image/.build/guest`
(override with `GUEST_DIR`). It uses an offline model fixture to drive actual
Pi tools and a Herdsman delegation, then removes the execution socket to
check that failures cannot silently run commands in the container.

## One container per mission

The default command boots one krun guest from `/opt/guest` before starting
Herdr. The Lead and its children share that guest through a container-local
Unix socket. Stopping the container discards the guest overlay. Put persistent
changes in `/workspace`, the only writable project mount, and keep linked
worktrees underneath it. Provide a separate volume for every mission.
If present, `/home/pi/.agents/skills` is shared read-only with the guest.

The `pi` launcher explicitly loads the router even for agents launched with
`--no-extensions`. It redirects `read`, `write`, `edit`, `ls`, `find`, `grep`,
`bash` and user shell commands. Guest HTTP destinations are denied by
default. `PI_GITHUB_PROJECT=owner/repo` opens read-only REST access to
that repository and public HTTPS Git fetches. Only REST receives the
installation token from `/run/secrets/pi-github`, superseded by an atomic
refresh to `/tmp/pi-mission/github-token` in tmpfs. The guest sees a
placeholder. Leave this option unset for missions without GitHub access.

Mount `/opt/preferences` read-only with `AGENTS.md`, `fast-tui.json`,
`themes/nord.json` and `herdr.toml` to apply the dashboard preferences.
Persist `/home/pi` in a dedicated named volume and use `pi auth login openai
--no-browser` within the container for its independent login.

Pi and its extensions, Herdr coordination, project discovery and
container-side Git operations still execute in Podman. This is not a sandbox
for arbitrary extensions or manual shell commands entered outside Pi.
Do not mount the host home, credentials or container engine socket.

Node is pinned to the upstream x86_64 binary because the Fedora Node 24 build
crashed on interactive startup with this extension set. Update the SHA-256
alongside the Node and Herdr version pins and rerun the mission test.
