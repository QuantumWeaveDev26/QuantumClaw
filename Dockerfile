# Stage 1: Build standalone production Next.js bundle (IP-protected — no src/ in final image)
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Stage 2: Ultra-lean native Baileys + Next.js runtime (~50 MB RAM per user, ZERO Chromium!)
FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATA_DIR=/data
ENV PORT=8080

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/node_modules ./node_modules

RUN mkdir -p /data && sed -i 's/\r$//' /app/scripts/start-container.sh && chmod +x /app/scripts/start-container.sh

EXPOSE 8080
CMD ["/app/scripts/start-container.sh"]
