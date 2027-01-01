# Changelog

## 0.3.0

- Merge pull request #24 from tdesaules-agentic/feat/22-gondolin-015 (128afa4)
- Merge pull request #23 from tdesaules-agentic/fix/19-node-ws (7be11f3)
- feat(runtime): qualify Gondolin 0.15.0 for mission execution (7cbf4f2)
- fix(runtime): update the Node runtime and WebSocket dependency (1900d6e)

## 0.2.0

- Merge pull request #18 from tdesaules-agentic/feat/15-guest-boundaries (ca592a6)
- Merge pull request #17 from tdesaules-agentic/feat/14-project-worktrees (27d118f)
- Merge pull request #16 from tdesaules-agentic/feat/13-mission-web-auth (52b40ae)
- feat(runtime): bound guest capacity and qualify nested isolation (b7ce6c0)
- feat(runtime): manage issue worktrees inside the persistent mission (2d3e105)
- feat(runtime): ship mission-scoped GitHub and public web hooks (d7c3c8b)

## 0.1.1

- Merge pull request #12 from tdesaules-agentic/fix/pi-startup (d48edaa)
- fix(runtime): register Herdr panes before Herdsman admits a Lead (8dd22c3)
- fix(runtime): ship Pi search and archive tools in the final image (82591e6)

## 0.1.0

- ci(actions): pin all delivery workflows to catalog 1.21.0 (53d1987)
- ci(actions): exercise the dedicated hosted KVM launcher fix (654ec35)
- test(runtime): identify failing KVM and isolation checks on hosted runners (44fdc4c)
- fix(actions): map hosted KVM access to Pi with catalog 1.19.1 (c024a4d)
- docs(readme): explain KVM qualification and tag delivery (5f62612)
- ci(actions): activate the verified 1.19.0 Agentic delivery graph (2efdf98)
- fix(deps): give Renovate updates scoped commit messages (19d2d32)
- ci(actions): align hosted run titles and guard maintenance credentials (65ae4e5)
- fix(ci): follow the Fedora 45 minimal tag on Quay (5914429)
- ci(actions): prepare annotated releases with the dedicated App (275b841)
- ci(actions): build source-bound runtime candidates and schedule maintenance (4393d47)
- build(runtime): check downloaded toolchains without shell pipelines (f5333d2)
- fix(runtime): give Herdr its own POSIX session (e469e7b)
- test(runtime): check guest token presence without shell interpolation (37150ab)
- feat(runtime): accept native Herdr clients over key-only SSH (cc4380e)
- feat(runtime): share Herdr and start one guest per mission on demand (25339d3)
- feat(runtime): support independent Pi login and scoped GitHub reads (01de1a7)
- feat(runtime): route Pi and Herdsman tools into a shared mission VM (b6faac2)
- feat(runtime): assemble the rootless Pi and Herdr runtime (d7b8f02)
