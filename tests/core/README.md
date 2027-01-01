# Herdr Core qualification lab

This AMD64 lab uses a disposable variant of the published Fedora-based
runtime 0.3.0. It changes neither the production entrypoint nor `hdr`.
The image includes Core 0.1.23, native Pi 1.12.0, Herdsman 0.63.0 and its
Linux observer. It disables the historical server in the test image, keeps
the production mission router and starts Core in a separate PID namespace.

## Reproduce

Use rootless Podman with KVM, a verified guest, Bash, Node, OpenSSH, curl,
tar and jq. Build on a trusted machine. The optional client pass also needs
Python 3, Xvfb, `xvfb-run`, `xauth` and graphical libraries for Herdr App.
Use a short private temporary path for Unix sockets. Run from the repository:

```sh
bash tests/core/build.sh
GUEST_DIR=/path/to/verified/guest CLIENTS=1 bash tests/core/smoke.sh
```

Set `CORE_PROFILES` to the absolute `core` directory of the `pi-team`
candidate to load its role instructions and permission lists. The lab
substitutes synthetic models and injects its offline provider. For example:

```sh
export CORE_PROFILES="$(realpath ../pi-team/core)"
bash tests/core/smoke.sh
CORE_FAILOVER=1 bash tests/core/smoke.sh
```

In the second pass the first Developer returns a simulated terminal report
after exhausted retries without calling tools. The Lead then requests a fresh
Developer with `model: probe/sol` and `thinking: high`. Only this model is
allowed as an override. The new session writes the file before the Reviewer
reads it. This checks handoff after a known failure. It does not detect
stalled models or measure live provider timeouts.

The default guest is `../gondolin-image/.build/guest`. Omit `CLIENTS=1` for
the headless Core and KVM tests. Release archives are checksum checked under
`.build/core-lab/`. Delete that cache and `localhost/agentic-core:lab` when
retiring the experiment. No production service, package or login is required.

The harness uses anonymous home and workspace volumes, a synthetic read-only
skill, a fresh SSH identity, strict host key verification and a random
loopback port. It mounts no host home, SSH client private key, real projects,
credential store or container socket. The remote server generates its own
disposable host key. It uses no extra capabilities or privileged mode.
Only run synthetic tasks here: the lab uses `--approve` on its own empty Git
fixture and does not enforce production-grade admission for arbitrary commands.

## Results and migration gates

On Fedora 45 with SELinux enforcing, the pinned App 0.1.21 under Xvfb created
a remote terminal through a private local `hc` client and SSH machine entry.
The local Core holds the machine directory; the remote Core owns the mission.
Closing the App preserved the shell. `hc-tui` 0.1.68 in a PTY reattached over
SSH, wrote to that shell and created a new tab. Reopening the App recovered
the original space, tab, terminal, shell PID and the second remote terminal.
Do not register the App machine with `--temp`: App hides temporary entries.

Two concurrent missions used separate guest IDs. Native Pi exercised all
seven tools. The verified Core Lead delegated a read to an Agent which
delegated a second read. Both returned the guest-only marker. The audit
correlated three caller PIDs with one guest. The synthetic children explicitly
declare the router and disable built-ins. An absent router stops the ordinary
launcher; removing the mission socket fails every probe operation.

The Chief starts a Manager in the trusted synthetic primary checkout and
messages its discovered target. The Manager delegates a fresh issue branch.
The assigned Lead reads the guest marker, sends an Architect to check it,
then asks a Developer to write a file and an independent read-only Reviewer
to verify it. The test checks the branch, file location and session results.

**No production cutover.** Stock Herdsman 0.63.0 provisions worktrees in
the Pi profile. `placement.mjs` adapts one checked location in the disposable
image only, accepting `/workspace/alpha` exclusively. It retains upstream
ownership checks. The lab records trust only for this synthetic repository.
Never mount the profile in a guest. A supported placement option and safe
handling of repository hooks and concurrent checkout changes are required
before real projects can use this path. Raw Core executions and unmanaged
shells are outside the router's guarantees. Native recovery, the six real
profiles, live accounts, desktop focus, keyboard and theme need qualification.
The simulated provider makes no model requests. Xvfb exercises control and
terminal continuity, not Niri, Wayland input or visual acceptance.
