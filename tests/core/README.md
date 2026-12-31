# Herdr Core qualification lab

This AMD64 lab uses a disposable variant of the published Fedora-based
runtime 0.2.0. It changes neither the production entrypoint nor `hdr`.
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

**No production cutover.** `/chief` works, but the live `start_coordinator`
schema reports `{"type":"string","const":"manager"}` for `role`.
The pinned [Core integration](https://github.com/boadij/pi-herdsman/blob/main/docs/guides/herdr-core.md)
cannot start an ordinary Lead from the Chief. The test checks this known
limitation and requires reassessment if the schema changes. It never silently
substitutes a Manager. Raw Core executions and unmanaged shells are outside
the router's guarantees. Native role recovery, missing-router behavior in
managed children, the eight production profiles, concurrent specialists,
ChatGPT login, live desktop focus, keyboard and theme still need qualification.
The simulated provider makes no model requests. Xvfb exercises control and
terminal continuity, not Niri, Wayland input or visual acceptance.
