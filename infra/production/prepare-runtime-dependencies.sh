#!/bin/sh
set -eu

# Generate the client with the locked build toolchain, then install a clean
# production dependency tree. Prisma's generator stays in the build stage.
npm install --global --ignore-scripts pnpm@9.15.0
pnpm install --frozen-lockfile --ignore-scripts
DATABASE_URL=postgresql://localhost/aiit_build pnpm db:generate
generated_client="$(dirname "$(dirname "$(realpath node_modules/@prisma/client)")")/.prisma/client"

mkdir -p /runtime
cp infra/production/runtime/package.json infra/production/runtime/pnpm-lock.yaml /runtime/
pnpm --dir /runtime --ignore-workspace install --prod --frozen-lockfile --ignore-scripts
runtime_client="$(dirname "$(dirname "$(realpath /runtime/node_modules/@prisma/client)")")/.prisma"
mkdir -p "$runtime_client"
cp -R "$generated_client" "$runtime_client/"
