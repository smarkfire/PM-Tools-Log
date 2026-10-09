# ============================================================
# 日志管理系统 PM-Tools-Log 一体化镜像（前端+后端单容器）
# 构建: docker buildx build --platform linux/arm64 -t <镜像>:<tag> --load .
# 运行依赖: 外部 PostgreSQL（k8s 里由 00-postgres.yaml 提供）
# ============================================================

# ---------- 前端构建 ----------
FROM node:20-alpine AS web-builder
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---------- 后端构建 ----------
FROM node:20-alpine AS server-builder
WORKDIR /build/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server/ ./
RUN npm run build && npm prune --omit=dev

# ---------- 运行镜像 ----------
FROM node:20-alpine
WORKDIR /app
COPY --from=server-builder /build/server/dist ./dist
COPY --from=server-builder /build/server/node_modules ./node_modules
COPY --from=server-builder /build/server/package.json ./package.json
COPY --from=web-builder /build/web/dist ./public

ENV NODE_ENV=production \
    PORT=3000 \
    WEB_DIST=/app/public \
    DB_SSL=false

EXPOSE 3000
# 启动时自动执行 initDb（幂等建表+系统配置种子），无需额外初始化步骤
CMD ["node", "dist/index.js"]
