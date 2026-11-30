# Vaakku: a zero-dependency Node server. It starts without any keys or .env file.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

# No npm install: the app has no dependencies. .dockerignore keeps .env, local data and the demo video out.
COPY --chown=node:node . .
USER node

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/manifest.webmanifest || exit 1

CMD ["node", "server.js"]
