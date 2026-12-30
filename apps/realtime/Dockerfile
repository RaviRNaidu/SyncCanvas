FROM node:22-slim
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/realtime/package.json apps/realtime/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @synccanvas/realtime --workspace @synccanvas/api --workspace @synccanvas/shared --include-workspace-root --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/realtime apps/realtime
RUN npm run build -w @synccanvas/shared && npm run build -w @synccanvas/api && npm run build -w @synccanvas/realtime
USER node
CMD ["node", "apps/realtime/dist/index.js"]
