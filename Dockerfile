# Stage 1: Build standalone production Next.js bundle (IP-protected — no src/ in final image)
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Stage 2: Lean isolated tenant runtime (Chromium + ffmpeg + compiled standalone server + WA worker)
FROM node:22-bookworm-slim AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    ffmpeg \
    fonts-noto-core \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV CHROME_PATH=/usr/bin/chromium
ENV DATA_DIR=/data
ENV PORT=8080

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/data/skills-catalog.json ./data/skills-catalog.json
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/node_modules/playwright-core ./node_modules/playwright-core

RUN mkdir -p /data && sed -i 's/\r$//' /app/scripts/start-container.sh && chmod +x /app/scripts/start-container.sh

EXPOSE 8080
CMD ["/app/scripts/start-container.sh"]
