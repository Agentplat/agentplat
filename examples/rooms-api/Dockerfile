FROM node:24-bookworm-slim AS base

WORKDIR /app
RUN corepack enable

FROM base AS build

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY examples/rooms-api/package.json examples/rooms-api/pnpm-lock.yaml ./examples/rooms-api/
COPY examples/rooms-api/scripts/container-packages.mjs ./examples/rooms-api/scripts/

RUN node examples/rooms-api/scripts/container-packages.mjs build

FROM base AS production-dependencies

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY examples/rooms-api/package.json examples/rooms-api/pnpm-lock.yaml ./examples/rooms-api/
COPY examples/rooms-api/scripts/container-packages.mjs ./examples/rooms-api/scripts/

RUN node examples/rooms-api/scripts/container-packages.mjs install \
  && pnpm --dir examples/rooms-api install --prod --frozen-lockfile --ignore-workspace

RUN --mount=from=build,source=/app/packages,target=/build-packages \
  node examples/rooms-api/scripts/container-packages.mjs copy /runtime /build-packages

FROM node:24-bookworm-slim

ENV NODE_ENV=production

COPY --from=production-dependencies /runtime /app
COPY examples/rooms-api/src /app/examples/rooms-api/src
COPY examples/rooms-api/scripts/migrate.mjs /app/examples/rooms-api/scripts/

WORKDIR /app/examples/rooms-api

USER node
EXPOSE 3000
CMD ["node", "src/index.mjs"]
