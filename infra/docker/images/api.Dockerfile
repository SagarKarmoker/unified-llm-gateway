# Single-VM production image (ADR-0007). Runs TypeScript through SWC because Nest/Swagger
# need decorator metadata; a compiled build is tracked as TD-2.
FROM node:22-alpine AS deps

RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .swcrc tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
COPY infra ./infra

RUN pnpm install --frozen-lockfile --prod=false

FROM node:22-alpine AS runtime

RUN apk add --no-cache curl && corepack enable
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY --from=deps /app ./
COPY infra/docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh && chown -R node:node /app

USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "-r", "/app/infra/docker/register.cjs", "apps/api/src/main.ts"]
