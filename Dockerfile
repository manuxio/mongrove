# Mongrove server mode (features/server-mode.md). Build: docker build -t mongrove .
# Run:   docker run -p 127.0.0.1:8080:8080 -v mongrove-data:/data --env-file deploy/mongrove.env mongrove
#
# The base image is pinned by digest (reproducible builds, no silent change of the base);
# Dependabot (.github/dependabot.yml, "docker") opens a pull request when a new digest is
# published (both FROM lines). Debian 13 (trixie): fewer outdated system packages than
# bookworm.

FROM node:26.15.1-trixie-slim@sha256:733cc443cf6497f7bbaa3e522c0367f36a806b53713eae68cbc28bfbc5e8849b AS build
WORKDIR /app
# Electron and the test MongoDB binary are dev tools: never downloaded in the image build.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 \
    MONGOMS_DISABLE_POSTINSTALL=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false
COPY package.json package-lock.json ./
RUN npm ci --no-audit
COPY . .
RUN npm run build:server \
 && npm prune --omit=dev --no-audit \
 && npm cache clean --force

FROM node:26.15.1-trixie-slim@sha256:733cc443cf6497f7bbaa3e522c0367f36a806b53713eae68cbc28bfbc5e8849b AS runtime
# Security fixes of the Debian packages published after the base image was built.
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    MONGROVE_PORT=8080 \
    MONGROVE_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/out/server ./out/server
COPY --from=build /app/out/web ./out/web
# The image's "node" user (uid 1000) owns only the data folder.
RUN mkdir -p /data && chown 1000:1000 /data
USER 1000:1000
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.MONGROVE_PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
STOPSIGNAL SIGTERM
CMD ["node", "out/server/main.js"]
