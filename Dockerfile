FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js policy.js movement.js matches.js monitor.cjs benchmark.cjs game.cjs ./
COPY security ./security
RUN mkdir -p /data && chown node:node /data
USER node
CMD ["node","server.js"]
