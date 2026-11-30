FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

FROM base AS runner
ENV NODE_ENV=production
RUN addgroup -S sosia && adduser -S sosia -G sosia

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

USER sosia
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3001/api/health || exit 1

CMD ["node", "src/index.js"]
