# QuantumClaw — Autonomous WhatsApp Executive AI OS

A standalone, containerized WhatsApp Executive AI Assistant built by **QuantumWeave AI / BrandMint AI** — designed for internal use first and white-label isolated deployment for clients.

## Features
- **WhatsApp Native Executive Agent:** Runs via linked WhatsApp Business Web (`scripts/wa-claw-worker.mjs`), responding in your Self-Chat and `/qclaw` commands, with English/Hindi/Kannada voice-note transcription via Sarvam `saaras:v3`.
- **Commitment Radar & Chat Triage:** Automatically classifies chats into `Needs You`, `Waiting`, and `Later`.
- **Approval-First Safety Guardrail:** Drafts outbound messages for 1-click or `👍` / `"send"` approval before anything is sent.
- **Missions & IST Automations:** Multi-day autonomous goals + scheduled Morning Briefings & Evening Radars.
- **Personal Wiki & Knowledge Base:** Save SOPs, pricing, links, and notes so the agent answers with grounded workspace knowledge.
- **1,010+ Open-Source Skills Marketplace:** Built-in searchable catalog from `aitmpl.com` (`davila7/claude-code-templates`) with live `SKILL.md` fetch, offline caching, and 1-click skill enablement.
- **Granular Privacy Firewall:** Per-chat `Read & Write` / `Read-Only` / `Blocked` controls + Group exclusion + isolated single-tenant Docker container.

## Quick Start (Docker)
```bash
cp .env.example .env
docker compose up -d --build
```
Open `http://localhost:8080`, scan the live WhatsApp QR code in **WhatsApp & Privacy**, and start messaging your Self-Chat!
