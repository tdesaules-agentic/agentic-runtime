# Quay retires superseded Fedora manifests; follow the major release tag.
FROM quay.io/fedora/fedora-minimal:45 AS base
# Fedora mirrors rotate patch levels; consume the current Fedora 45 fixes.
# hadolint ignore=DL3041
RUN microdnf install -y --setopt=install_weak_deps=0 libatomic libstdc++ ca-certificates git-core qemu-img procps-ng \
    && microdnf clean all
ENV PATH="/usr/local/bin:/opt/pi/node_modules/.bin:/usr/bin"

FROM base AS build
# hadolint ignore=DL3041
RUN microdnf install -y --setopt=install_weak_deps=0 tar xz && microdnf clean all
ARG NODE_VERSION=26.13.1
RUN curl -fsSL --retry 3 "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" -o /tmp/node.tar.xz \
    && echo '5c063e46bab0fbc1c17cc445d7ff129cbdcd0471be6ed83b6ab864f8143bc864  /tmp/node.tar.xz' > /tmp/node.sha256 \
    && sha256sum -c /tmp/node.sha256 \
    && tar -xJf /tmp/node.tar.xz --strip-components=1 -C /usr/local
WORKDIR /opt/pi
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
ARG HERDR_VERSION=0.9.5
RUN curl -fsSL --retry 3 "https://github.com/herdrdev/herdr/releases/download/v${HERDR_VERSION}/herdr-linux-x86_64" -o /usr/local/bin/herdr \
    && echo '14d9e8bc8b4a9e0118d77c32266f76d461f09b40342eb23752960bd89f59929d  /usr/local/bin/herdr' > /tmp/herdr.sha256 \
    && sha256sum -c /tmp/herdr.sha256 \
    && chmod 755 /usr/local/bin/herdr \
    && mkdir -p /opt/pi/extensions \
    && PI_CODING_AGENT_DIR=/opt/pi herdr integration install pi

FROM base AS final
# Pi checks for its search tools in the coordinator, outside the guest.
# hadolint ignore=DL3041
RUN microdnf install -y --setopt=install_weak_deps=0 openssh-server fd-find ripgrep tar gzip \
    && microdnf clean all
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/LICENSE /usr/local/share/licenses/node/LICENSE
COPY --from=build /opt/pi /opt/pi
COPY --from=build /usr/local/bin/herdr /usr/local/bin/herdr
COPY runtime/ /opt/pi/runtime/
COPY --chmod=755 runtime/pi /usr/local/bin/pi
RUN echo 'pi:x:1000:1000:Pi:/home/pi:/bin/sh' >> /etc/passwd \
    && echo 'pi:x:1000:' >> /etc/group \
    && mkdir -p /workspace /home/pi/.pi/agent/extensions \
    && ln -s /opt/pi/extensions/herdr-agent-state.ts /home/pi/.pi/agent/extensions/herdr-agent-state.ts \
    && chown -R 1000:1000 /home/pi /workspace
COPY --chown=1000:1000 settings.json /home/pi/.pi/agent/settings.json
ENV HOME=/home/pi SHELL=/bin/sh GONDOLIN_VMM=krun GONDOLIN_GUEST_DIR=/opt/guest
USER 1000:1000
WORKDIR /workspace
RUN pi --version && herdr --version && gondolin --help >/dev/null && qemu-img --version
CMD ["node", "/opt/pi/runtime/mission.mjs"]
