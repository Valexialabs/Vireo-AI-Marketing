# syntax=docker/dockerfile:1
# Vireo DXP: one image that serves the API, the SDK and the built web app.
#   docker build -t vireo-dxp .
#   docker run -p 4600:4600 --env-file .env -v vireo-data:/data vireo-dxp

# ---- build: install everything, typecheck, build the SDK and web app, then drop dev dependencies
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/engine/package.json packages/engine/
COPY packages/ai/package.json packages/ai/
COPY packages/sdk/package.json packages/sdk/
RUN npm ci --no-audit --no-fund
COPY apps ./apps
COPY packages ./packages
RUN npx turbo run typecheck build && npm prune --omit=dev --no-audit --no-fund

# ---- runtime: only what the server needs, running as a non-root user.
# The API is TypeScript run directly by Node 24 (built-in type stripping), so no compile step.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    PORT=4600 \
    HOST=0.0.0.0 \
    VIREO_DATA_DIR=/data
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/apps/api ./apps/api
COPY --from=build --chown=node:node /app/apps/web/package.json ./apps/web/package.json
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4600
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--no-warnings", "apps/api/src/index.ts"]
