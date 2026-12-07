# Imagem de produção do app (servidor Node gerado por `npm run build`). Três estágios para a imagem final ficar pequena:
#  1) build: instala tudo e gera .output/ (servidor + arquivos estáticos, já com as dependências embutidas)
#  2) deps:  instala SÓ as dependências de produção (usadas pelos scripts db:migrate e admin:create)
#  3) final: copia o resultado e roda sem privilégios de administrador
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/.output ./.output
COPY package.json ./
# Só o necessário para `npm run db:migrate` e `npm run admin:create` dentro do container.
COPY db ./db
COPY scripts ./scripts
COPY src/server ./src/server
COPY src/lib ./src/lib
USER node
EXPOSE 3000
# /api/saude testa a conexão com o banco: se o banco cair, o container fica "unhealthy" (visível em `docker compose ps`).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
