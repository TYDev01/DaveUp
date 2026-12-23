# The nightly backup, and the tools to restore one (README, "Backups").
# Postgres 18's programs can copy any older server. The server itself is here
# too: every backup is restored into a throwaway one to prove that it works.
FROM postgres:18-alpine
RUN apk add --no-cache nodejs npm
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace=@daveup/api --no-audit --no-fund
COPY tsconfig.base.json ./
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/src/backup apps/api/src/backup
COPY apps/api/src/lib/s3.ts apps/api/src/lib/
# Postgres refuses to run as root.
USER postgres
ENV HOME=/tmp npm_config_update_notifier=false
WORKDIR /app/apps/api
# Not the image's own: this container is not a database server.
ENTRYPOINT []
CMD ["npm", "run", "--silent", "backup"]
