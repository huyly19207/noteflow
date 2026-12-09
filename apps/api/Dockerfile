# Multi-stage Dockerfile for NoteFlow API + WebSocket (Render Docker / Google Cloud Run / VPS)
FROM node:22-alpine AS builder
WORKDIR /app

RUN apk add --no-cache openssl

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api

RUN npm ci --include=dev --workspace=@note/shared-types --workspace=@note/editor-core --workspace=@note/sync-engine --workspace=@note/api --include-workspace-root
RUN npm run build --workspace=@note/shared-types \
 && npm run build --workspace=@note/editor-core \
 && npm run build --workspace=@note/sync-engine \
 && npm run db:generate --workspace=@note/api \
 && npm run build --workspace=@note/api

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000

RUN apk add --no-cache openssl

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/prisma ./apps/api/prisma
COPY --from=builder /app/apps/api/scripts ./apps/api/scripts

EXPOSE 4000
CMD ["npm", "run", "start:prod", "--workspace=@note/api"]
