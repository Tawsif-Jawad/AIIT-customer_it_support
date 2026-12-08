FROM docker.io/library/node:26.8.1-trixie-slim@sha256:c0753125a3789977aefe869cbebccf70e3cfd7ea84ca48547458f02e4f1d7146 AS web-source
WORKDIR /app
COPY apps/web/package.json ./apps/web/package.json
COPY apps/web/src ./apps/web/src
COPY apps/web/public ./apps/web/public
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/shared/src/ingress.ts packages/shared/src/isolation.ts packages/shared/src/workstation-context.ts ./packages/shared/src/
RUN node --check apps/web/src/server.ts && node --check apps/web/src/landing.ts

FROM cgr.dev/chainguard/node:latest@sha256:b294512285f1dac39e1d3413a223dc9e01567d6832ea8a22193a2ac3b0d1e37f AS runtime-base
USER 0:0
COPY infra/production/remove-node-build-tools.cjs /tmp/remove-node-build-tools.cjs
RUN ["/usr/bin/node", "/tmp/remove-node-build-tools.cjs"]

FROM scratch
COPY --from=runtime-base / /
WORKDIR /app
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENTRYPOINT ["/usr/bin/node"]
ENV NODE_ENV=production
COPY --from=web-source /app ./
USER 65532:65532
EXPOSE 3000
CMD ["/app/apps/web/src/server.ts"]
