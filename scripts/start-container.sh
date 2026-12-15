#!/bin/sh
set -e
mkdir -p "${DATA_DIR:-/data}"
echo "[QuantumClaw] Starting isolated WhatsApp AI Executive Worker on :3011..."
node /app/scripts/wa-claw-worker.mjs &
echo "[QuantumClaw] Starting QuantumClaw Web & API Server on :${PORT:-8080}..."
exec node /app/server.js
