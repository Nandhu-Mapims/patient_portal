# APH patient portal: the API with the built web app, and the sync worker (same image, different command).
# No settings or secrets are in the image: they come from server/.env at run time (docs/vps-docker.md).
FROM node:22-bookworm-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
# The screenshot guard is always on in this image: client/.env is never copied in (.dockerignore).
ARG VITE_HOSPITAL_SITE_URL=""
ENV VITE_HOSPITAL_SITE_URL=$VITE_HOSPITAL_SITE_URL
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production
# The hospital's clock: "backfill --until 06:00" means 06:00 in India, whatever the VPS is set to.
ENV TZ=Asia/Kolkata
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/src ./src
COPY --from=client /app/client/dist /app/client/dist
USER node
EXPOSE 4100
CMD ["node", "--env-file=/run/portal.env", "src/index.js"]
