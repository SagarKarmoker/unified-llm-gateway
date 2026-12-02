# Single-VM production image (ADR-0007). Runs TypeScript through SWC because Nest/Swagger
# need decorator metadata; a compiled build is tracked as TD-2.
#
# The image serves the api and the worker only. The React/Vite console (`apps/web`) is a
# separate frontend: it is never copied here and its tooling is filtered out of the install
# (TD-35). The other large win over the old image is ownership: the runtime stage sets /app's
# owner via COPY --chown instead of a `chown -R` layer that rewrote every file (~270 MB dup).
FROM node:22-alpine AS deps

RUN corepack enable
WORKDIR /app

# Root manifests first: workspace definition, lockfile, and the SWC/TS config the runtime
# loader reads from the image root.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .swcrc tsconfig.base.json ./

# Only the workspace projects the api/worker graph needs. `apps/web` is intentionally absent.
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
COPY packages ./packages
COPY scripts ./scripts
COPY infra ./infra

# devDependencies stay in the image by design: `@swc-node/register` and `typescript` are root
# devDependencies and are the runtime loader (ADR-0004/ADR-0007). The filter narrows the install
# to the api + worker dependency graphs plus the root project. It does not drop every dev
# package: devDependencies of in-scope workspace projects (e.g. drizzle-kit via packages/db,
# vitest at the root) still land. Removing those needs the compiled build (TD-2).
# The asserts fail the build if a future lockfile change drops the runtime loader.
RUN pnpm install --frozen-lockfile --prod=false \
      --filter "@gateway/api..." \
      --filter "@gateway/worker..." \
      --filter "." \
 && test -d node_modules/@swc-node/register \
 && test -d node_modules/typescript

FROM node:22-alpine AS runtime

RUN apk add --no-cache curl && corepack enable
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

# --chown on the COPY (not a later `chown -R`) keeps ownership without a second full copy of
# the ~230 MB app tree; a recursive chown layer above a COPY rewrites every file.
COPY --chown=node:node --from=deps /app ./
COPY --chown=node:node infra/docker/entrypoint.sh /usr/local/bin/entrypoint.sh
# Only /app itself needs its owner fixed; the tree arrived already owned by node.
RUN chmod +x /usr/local/bin/entrypoint.sh && chown node:node /app

USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "-r", "/app/infra/docker/register.cjs", "apps/api/src/main.ts"]
