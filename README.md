# Pi container

Native Linux x86_64 runtime for rootless Podman. The separate
`tdesaules-agentic/gondolin-image` project owns the development toolchains
and guest kernel. No personal configuration or credentials belong in the image.

```sh
podman build --format docker -t localhost/pi-container:phase4 .
bash test.sh
```

The default command starts the Herdr TUI server. Pi packages are installed
under `/opt/pi/node_modules` and the integration under `/opt/pi/extensions`.
The image alone does not redirect Pi tools into a VM. Until the tool routing
and child agents are qualified, use it for isolated runtime tests only.
