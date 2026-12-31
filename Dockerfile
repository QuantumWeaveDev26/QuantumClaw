# Stage 1: Build standalone production Next.js bundle (IP-protected — no src/ in final image)
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Stage 2: On-demand Cloud Browser (0 MB idle RAM) + native Baileys + Next.js runtime
FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    chromium \
    fonts-liberation \
    libnss3 \
    libgbm1 \
    libasound2 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATA_DIR=/data
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium
ENV NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/data/skills-catalog.json ./data/skills-catalog.json

RUN mkdir -p /data && sed -i 's/\r$//' /app/scripts/start-container.sh && chmod +x /app/scripts/start-container.sh

EXPOSE 8080
CMD ["/app/scripts/start-container.sh"]
