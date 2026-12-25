# Três etapas: a imagem final leva só o necessário para correr, sem código-fonte
# nem ferramentas de compilação, e corre com um utilizador sem privilégios.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM node:24-alpine AS build
WORKDIR /app
# Endereços públicos: ficam gravados no código ao compilar. Não são segredos.
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SITE_URL=https://gestao.rr-contabilidade.com \
    NEXT_PUBLIC_IRS_URL=https://irs.rr-contabilidade.com \
    NEXT_PUBLIC_GESTAO_URL=https://gestao.rr-contabilidade.com \
    NEXT_PUBLIC_EMPRESAS_URL=https://portal.rr-contabilidade.com
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 TZ=UTC
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/db ./db
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD wget -qO- http://127.0.0.1:3000/api/saude || exit 1
CMD ["sh", "-c", "node scripts/migrar.mjs && exec node server.js"]
