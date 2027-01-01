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
ARG MISE_VERSION=2026.12.23
ARG MISE_SHA256=de056bf64d652e1c35b1454f1ac17f4eea1ca03338aa05ec25aaba031509291b
RUN curl -fsSL --retry 3 "https://github.com/jdx/mise/releases/download/v${MISE_VERSION}/mise-v${MISE_VERSION}-linux-x64" -o /usr/local/bin/mise \
    && echo "${MISE_SHA256}  /usr/local/bin/mise" > /tmp/mise.sha256 \
    && sha256sum -c /tmp/mise.sha256 && chmod 755 /usr/local/bin/mise
WORKDIR /opt/mise
COPY tools/mise.toml tools/mise.lock ./
ENV MISE_DATA_DIR=/opt/mise MISE_TRUSTED_CONFIG_PATHS=/opt/mise MISE_ALL_COMPILE=false
RUN mise install --locked \
    && for tool in node npm npx herdr fd rg pi; do \
        source=$(mise which "$tool") && test -x "$source" && ln -s "$source" "/usr/local/bin/$tool" || exit 1; \
    done \
    && mv /usr/local/bin/pi /usr/local/bin/pi-native \
    && pi-native --version && node -v && herdr --version
WORKDIR /opt/pi
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
RUN mkdir -p /opt/pi/extensions \
    && PI_CODING_AGENT_DIR=/opt/pi herdr integration install pi

FROM base AS final
# Pi checks for its search tools in the coordinator, outside the guest.
# hadolint ignore=DL3041
RUN microdnf install -y --setopt=install_weak_deps=0 openssh-server tar gzip \
    && microdnf clean all
COPY --from=build /usr/local/bin/ /usr/local/bin/
COPY --from=build /opt/mise /opt/mise
COPY --from=build /opt/pi /opt/pi
COPY runtime/ /opt/pi/runtime/
COPY --chmod=755 runtime/pi /usr/local/bin/pi
RUN echo 'pi:x:1000:1000:Pi:/home/pi:/bin/sh' >> /etc/passwd \
    && echo 'pi:x:1000:' >> /etc/group \
    && mkdir -p /workspace /home/pi/.pi/agent/extensions \
    && ln -s /opt/pi/extensions/herdr-agent-state.ts /home/pi/.pi/agent/extensions/herdr-agent-state.ts \
    && chown -R 1000:1000 /home/pi /workspace
COPY --chown=1000:1000 settings.json /home/pi/.pi/agent/settings.json
ENV HOME=/home/pi SHELL=/bin/sh GONDOLIN_VMM=krun GONDOLIN_GUEST_DIR=/opt/guest
ENV MISE_SYSTEM_DATA_DIR=/opt/mise MISE_ALL_COMPILE=false MISE_PARANOID=1
USER 1000:1000
WORKDIR /workspace
RUN pi --version && herdr --version && gondolin --help >/dev/null && qemu-img --version
CMD ["node", "/opt/pi/runtime/mission.mjs"]
