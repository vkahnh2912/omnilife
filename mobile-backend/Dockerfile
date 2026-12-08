FROM node:24-bookworm-slim
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY *.cjs *.sql ./
COPY admin/ ./admin/
COPY dashboard/ ./dashboard/
RUN install -d -o node -g node /var/lib/omnilife

ENV NODE_ENV=production \
    MOBILE_HOST=0.0.0.0 \
    MOBILE_DB=/var/lib/omnilife/mobile.sqlite
USER node
EXPOSE 8787
CMD ["node", "server.cjs"]
