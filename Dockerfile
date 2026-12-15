# Number Quest, built in two stages: the first one compiles the TypeScript with
# the development tools, the second one is a small image that only holds what
# the server needs to run (the compiled code and the public files) and runs as
# an unprivileged user.

# ---- Stage 1: build ----
FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# ---- Stage 2: run ----
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

WORKDIR /app

# package.json is read at start-up because it says the code is an ES module.
# There are no runtime dependencies, so node_modules is not needed.
COPY --chown=node:node package.json ./
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node public/ ./public/

# Sessions and the game history are written here. Mount a volume on it to keep them.
RUN mkdir -p /app/data && chown node:node /app/data

USER node

EXPOSE 3000

CMD ["node", "dist/server/main.js"]
