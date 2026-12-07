FROM docker.io/library/node:26.8.1-trixie-slim@sha256:c0753125a3789977aefe869cbebccf70e3cfd7ea84ca48547458f02e4f1d7146 AS dependencies
WORKDIR /build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY infra/production/runtime/package.json infra/production/runtime/pnpm-lock.yaml ./infra/production/runtime/
COPY apps/api/prisma/schema.prisma ./apps/api/prisma/schema.prisma
COPY infra/production/prepare-runtime-dependencies.sh ./prepare-runtime-dependencies.sh
RUN sh ./prepare-runtime-dependencies.sh

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c
WORKDIR /app
ENV NODE_ENV=production AIIT_SKIP_DOTENV=1
COPY --from=dependencies /runtime/node_modules ./node_modules
COPY apps/worker/package.json ./apps/worker/package.json
COPY apps/worker/src/main.ts apps/worker/src/office-diagnostic-worker.ts apps/worker/src/notification-worker.ts apps/worker/src/rehearsal-smtp.ts ./apps/worker/src/
COPY apps/api/package.json ./apps/api/package.json
COPY apps/api/src ./apps/api/src
COPY packages/shared/src ./packages/shared/src
COPY packages/connectors/src ./packages/connectors/src
USER 65532:65532
CMD ["/app/apps/worker/src/main.ts"]
