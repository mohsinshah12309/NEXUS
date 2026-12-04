# Multi-stage production Dockerfile for @nexus/worker (non-root node:20-alpine)
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.build.json ./
COPY packages ./packages
COPY apps/api/package.json ./apps/api/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/mcp-server/package.json ./apps/mcp-server/package.json

RUN npm ci --ignore-scripts

COPY apps/worker ./apps/worker
RUN npx tsc -b apps/worker/tsconfig.json

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist

RUN chown -R node:node /app
USER node

CMD ["node", "apps/worker/dist/main.js"]
