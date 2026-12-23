FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY scripts/seed.js scripts/database.js ./scripts/
RUN npm run seed && mkdir /app/data && chown node:node /app/data
COPY src/ ./src/
COPY public/ ./public/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7860 DB_PATH=/app/data/twiggy.sqlite
USER node
VOLUME ["/app/data"]
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/ready').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "src/server.js"]
