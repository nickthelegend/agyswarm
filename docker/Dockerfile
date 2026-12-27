# The official agy binary targets glibc on both Linux/arm64 and Linux/amd64.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl dbus dbus-bin git gnome-keyring \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://antigravity.google/cli/install.sh -o /tmp/agy-install.sh \
 && bash /tmp/agy-install.sh --dir /usr/local/bin \
 && rm /tmp/agy-install.sh \
 && agy --version

COPY agyswarm-profile /usr/local/bin/agyswarm-profile
COPY task.mjs /opt/agyswarm/task.mjs
# A Windows checkout can contain CRLF, including on the shebang line.
RUN sed -i 's/\r$//' /usr/local/bin/agyswarm-profile \
 && chmod 755 /usr/local/bin/agyswarm-profile \
 && bash -n /usr/local/bin/agyswarm-profile && node --check /opt/agyswarm/task.mjs

# Host clones can have mode 0700. Match the host's non-root UID on POSIX.
ARG WORKER_UID=1000
RUN test "$WORKER_UID" -gt 0 && usermod -u "$WORKER_UID" node && chown -R node:node /home/node
USER node
WORKDIR /home/node
ENV HOME=/home/node XDG_RUNTIME_DIR=/tmp/agyswarm-session \
    DBUS_SESSION_BUS_ADDRESS=unix:path=/tmp/agyswarm-session/bus \
    GNOME_KEYRING_CONTROL=/tmp/agyswarm-session/keyring
ENTRYPOINT ["agyswarm-profile", "start"]
