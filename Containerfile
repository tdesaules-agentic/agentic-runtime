FROM quay.io/fedora/fedora-minimal:45@sha256:8893c5c9963cafd562ad2dded7c7ffd50c3e15a59640189391a660d2c48a1b4d AS base
RUN microdnf install -y --setopt=install_weak_deps=0 nodejs24 ca-certificates git-core qemu-img procps-ng \
    && microdnf clean all
ENV PATH="/opt/pi/node_modules/.bin:/usr/local/bin:/usr/bin"

FROM base AS build
RUN microdnf install -y --setopt=install_weak_deps=0 nodejs24-npm
WORKDIR /opt/pi
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
ARG HERDR_VERSION=0.9.5
RUN curl -fsSL --retry 3 "https://github.com/herdrdev/herdr/releases/download/v${HERDR_VERSION}/herdr-linux-x86_64" -o /usr/local/bin/herdr \
    && echo '14d9e8bc8b4a9e0118d77c32266f76d461f09b40342eb23752960bd89f59929d  /usr/local/bin/herdr' | sha256sum -c - \
    && chmod 755 /usr/local/bin/herdr \
    && mkdir -p /opt/pi/extensions \
    && PI_CODING_AGENT_DIR=/opt/pi herdr integration install pi

FROM base
COPY --from=build /opt/pi /opt/pi
COPY --from=build /usr/local/bin/herdr /usr/local/bin/herdr
RUN echo 'pi:x:1000:1000:Pi:/home/pi:/bin/sh' >> /etc/passwd \
    && echo 'pi:x:1000:' >> /etc/group \
    && mkdir -p /workspace /home/pi/.pi/agent \
    && chown -R 1000:1000 /home/pi /workspace
COPY --chown=1000:1000 settings.json /home/pi/.pi/agent/settings.json
ENV HOME=/home/pi SHELL=/bin/sh GONDOLIN_VMM=krun GONDOLIN_GUEST_DIR=/opt/guest
USER 1000:1000
WORKDIR /workspace
RUN pi --version && herdr --version && gondolin --help >/dev/null && qemu-img --version
CMD ["herdr", "server"]
