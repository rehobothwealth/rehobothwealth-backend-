FROM node:22-alpine AS base
RUN apk add --no-cache openssl
WORKDIR /usr/src/app

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY . .

FROM base AS development
ENV NODE_ENV=development
EXPOSE 3000
CMD ["npm", "run", "start:dev"]

FROM base AS build
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS production
RUN apk add --no-cache openssl
WORKDIR /usr/src/app
ENV NODE_ENV=production
EXPOSE 3000

COPY --from=build --chown=node:node /usr/src/app/package.json ./
COPY --from=build --chown=node:node /usr/src/app/node_modules ./node_modules
COPY --from=build --chown=node:node /usr/src/app/dist ./dist
COPY --from=build --chown=node:node /usr/src/app/prisma ./prisma

USER node
CMD ["node", "dist/main.js"]
