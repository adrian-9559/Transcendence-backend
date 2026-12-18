# Transcendence backend — Express 5 + TypeScript (Node 24).
# Multi-stage: deps -> build -> prod. La carpeta `drizzle/` se copia a
# la imagen final porque `migrateSchema()` la exige en arranque.

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.json tsconfig.build.json drizzle.config.ts ./
COPY src ./src
COPY drizzle ./drizzle
RUN npm run build

FROM node:24-alpine AS prod
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Migraciones Drizzle: obligatorias en runtime (ver src/database/migrate.ts).
COPY --from=build /app/drizzle ./drizzle
# Scripts operativos (p. ej. crear el usuario demo con `make demo`).
COPY scripts ./scripts
RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app
EXPOSE 3000
CMD ["node", "dist/main.js"]
