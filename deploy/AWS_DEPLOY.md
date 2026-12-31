# Deploying Qone on AWS EC2 (AWS Activate Ready)

Qone currently runs live on Dell Deploy at `https://qone.agentarjun.tech`. Whenever you want to scale Qone onto your **BrandMint AI AWS Activate account (`791502508618`)**, follow this 5-minute single-node setup — zero code changes required.

## Recommended Instance Spec
- **Region:** `ap-south-1` (Asia Pacific — Mumbai) for lowest WhatsApp & Indian portal latency.
- **Instance Type:** `t3.medium` (2 vCPU, 4 GB RAM — handles 10–15 concurrent Baileys tenants + Playwright Chromium sessions comfortably) or `t3.large` (8 GB RAM for 25+ users).
- **OS:** Ubuntu 24.04 LTS.
- **Storage:** 40 GB `gp3` EBS volume (persists `/data` for workspaces, encrypted Browser Vault, Baileys auth sessions, and persistent Chromium cookies).
- **Security Group Inbound Rules:** TCP `22` (SSH — your IP only), TCP `80` (HTTP), TCP `443` (HTTPS).
- **Elastic IP:** Allocate and attach one static Elastic IP, then point your domain DNS `A` record (`qone.yourdomain.com`) to it.

## 1. Install Docker on Ubuntu EC2
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
```

## 2. Clone Deployment Config & Set Environment Secrets
```bash
mkdir -p ~/qone && cd ~/qone
curl -O https://raw.githubusercontent.com/QuantumWeaveDev26/QuantumClaw/main/deploy/docker-compose.aws.yml

cat << 'EOF' > .env
QONE_DOMAIN=qone.agentarjun.tech
PUBLIC_BASE_URL=https://qone.agentarjun.tech
OPENAI_API_KEY=sk-...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
META_WA_ACCESS_TOKEN=...
META_WA_PHONE_NUMBER_ID=...
META_WA_VERIFY_TOKEN=...
META_WA_BOT_PHONE=919187951540
QONE_VAULT_SECRET=replace-with-random-64-hex-chars
QONE_SESSION_SECRET=replace-with-random-64-hex-chars
EOF
```

> **Tip:** Generate strong random secrets with `openssl rand -hex 32`.

## 3. Start Qone with Automatic HTTPS
```bash
docker compose -f docker-compose.aws.yml pull
docker compose -f docker-compose.aws.yml up -d
```

Caddy automatically obtains and renews a Let's Encrypt TLS certificate for `QONE_DOMAIN` and proxies HTTPS traffic to Qone (`port 3010`).

## 4. Enable 1-Minute Proactive Scheduler Cron on EC2
```bash
(crontab -l 2>/dev/null; echo "* * * * * curl -sf -X POST http://127.0.0.1:3010/api/scheduler/tick >/dev/null 2>&1") | crontab -
```

*(Note: Qone's internal Baileys worker already triggers `/api/scheduler/tick` every 60 seconds automatically; adding the host cron is optional redundancy.)*

## 5. Updating to Latest Release
```bash
docker compose -f docker-compose.aws.yml pull && docker compose -f docker-compose.aws.yml up -d
```
