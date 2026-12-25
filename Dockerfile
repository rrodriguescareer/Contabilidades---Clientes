# Três etapas: a imagem final leva só o necessário para correr, sem código-fonte
# nem ferramentas de compilação, e corre com um utilizador sem privilégios.
# A pasta não se pode chamar /app: o Next confunde-a com a sua pasta app e serve
# a página /app no lugar da inicial.
FROM node:24-alpine AS deps
WORKDIR /projeto
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM node:24-alpine AS build
WORKDIR /projeto
# Endereços públicos: ficam gravados no código ao compilar. Não são segredos.
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SITE_URL=https://gestao.rr-contabilidade.com \
    NEXT_PUBLIC_IRS_URL=https://irs.rr-contabilidade.com \
    NEXT_PUBLIC_GESTAO_URL=https://gestao.rr-contabilidade.com \
    NEXT_PUBLIC_EMPRESAS_URL=https://portal.rr-contabilidade.com
COPY --from=deps /projeto/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /projeto
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 TZ=UTC
COPY --from=build --chown=node:node /projeto/.next/standalone ./
COPY --from=build --chown=node:node /projeto/.next/static ./.next/static
COPY --from=build --chown=node:node /projeto/public ./public
COPY --from=build --chown=node:node /projeto/scripts ./scripts
COPY --from=build --chown=node:node /projeto/db ./db
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD wget -qO- http://127.0.0.1:3000/api/saude || exit 1
CMD ["sh", "-c", "node scripts/migrar.mjs && exec node server.js"]
