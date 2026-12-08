FROM docker.io/library/node:26.8.1-trixie-slim@sha256:c0753125a3789977aefe869cbebccf70e3cfd7ea84ca48547458f02e4f1d7146 AS dependencies
WORKDIR /build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY infra/production/runtime/package.json infra/production/runtime/pnpm-lock.yaml ./infra/production/runtime/
COPY apps/api/prisma/schema.prisma ./apps/api/prisma/schema.prisma
COPY infra/production/prepare-runtime-dependencies.sh ./prepare-runtime-dependencies.sh
RUN sh ./prepare-runtime-dependencies.sh

FROM cgr.dev/chainguard/node:latest@sha256:b294512285f1dac39e1d3413a223dc9e01567d6832ea8a22193a2ac3b0d1e37f AS runtime-base
USER 0:0
COPY infra/production/remove-node-build-tools.cjs /tmp/remove-node-build-tools.cjs
RUN ["/usr/bin/node", "/tmp/remove-node-build-tools.cjs"]

FROM scratch
COPY --from=runtime-base / /
WORKDIR /app
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENTRYPOINT ["/usr/bin/node"]
ENV NODE_ENV=production AIIT_SKIP_DOTENV=1
COPY --from=dependencies /runtime/node_modules ./node_modules
COPY apps/worker/package.json ./apps/worker/package.json
COPY apps/worker/src/main.ts apps/worker/src/office-diagnostic-worker.ts apps/worker/src/notification-worker.ts apps/worker/src/rehearsal-smtp.ts apps/worker/src/postgres-config.ts ./apps/worker/src/
COPY apps/api/package.json ./apps/api/package.json
COPY apps/api/src ./apps/api/src
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/connectors/package.json ./packages/connectors/package.json
COPY packages/shared/src ./packages/shared/src
COPY packages/connectors/src ./packages/connectors/src
USER 65532:65532
CMD ["/app/apps/worker/src/main.ts"]
