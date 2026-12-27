# Build context: repository root. docker build -f apps/gateway/Dockerfile .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/gateway/package.json apps/gateway/
RUN pnpm install --frozen-lockfile --filter @libertino/gateway...
COPY packages/contracts packages/contracts
COPY apps/gateway apps/gateway
RUN pnpm --filter @libertino/gateway deploy --legacy --prod /out

FROM node:24-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
# The studio's video editor, and fonts for captions in most languages.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
COPY --from=build /out ./
# Docker gives a new volume the owner of the folder it covers.
RUN install -d -o node -g node /media
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/server.ts"]
