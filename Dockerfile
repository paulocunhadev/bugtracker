# Estágio de build: gera o bundle estático do React
FROM node:22-alpine AS builder
WORKDIR /app
COPY client/package*.json client/
RUN cd client && npm install --no-audit --no-fund
COPY client/ client/
RUN cd client && npm run build

# Estágio final: só a API + o dist do cliente (sem ferramentas de build)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY server/package*.json server/
RUN cd server && npm install --omit=dev --no-audit --no-fund && rm -rf ~/.npm
COPY server/src server/src
COPY scripts/snapshot.mjs scripts/
COPY --from=builder /app/client/dist client/dist
EXPOSE 3000
# HEALTHCHECK em forma de shell para que ${PORT} seja expandido pelo sh
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["node", "server/src/index.js"]
