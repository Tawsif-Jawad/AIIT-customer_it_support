FROM docker.io/library/node:26.8.1-trixie-slim@sha256:c0753125a3789977aefe869cbebccf70e3cfd7ea84ca48547458f02e4f1d7146 AS web-source
WORKDIR /app
COPY apps/web/package.json ./apps/web/package.json
COPY apps/web/src ./apps/web/src
COPY apps/web/public ./apps/web/public
COPY packages/shared/src/ingress.ts packages/shared/src/isolation.ts packages/shared/src/workstation-context.ts ./packages/shared/src/
RUN node --check apps/web/src/server.ts && node --check apps/web/src/landing.ts

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c
WORKDIR /app
ENV NODE_ENV=production
COPY --from=web-source /app ./
USER 65532:65532
EXPOSE 3000
CMD ["/app/apps/web/src/server.ts"]
