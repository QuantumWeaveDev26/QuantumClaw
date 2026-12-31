#!/usr/bin/env node
/**
 * Qone Multi-Tenant WhatsApp WebSocket Pool (@whiskeysockets/baileys)
 * - Runs isolated Baileys sessions per user (Map<userId, TenantSession>)
 * - 'owner' reuses existing data/wa-baileys-auth (100% backwards-compatible)
 * - Each new signed-up user gets data/tenants/<userId>/wa-baileys-auth (~40 MB RAM each)
 * - Also triggers /api/scheduler/tick every 60s across ALL tenants
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createTenantSession } from './wa-tenant-session.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = Number(process.env.WA_WORKER_PORT || 3011);
const APP_PORT = Number(process.env.PORT || process.env.APP_PORT || 3010);
const APP_BASE_URL = process.env.APP_BASE_URL || `http://127.0.0.1:${APP_PORT}`;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
const INTERNAL_WORKER_SECRET =
  process.env.QCLAW_INTERNAL_SECRET ||
  `${process.env.QCLAW_AUTH_SECRET || 'Q1_hmac_secret_2026_v1'}:internal_worker`;

fs.mkdirSync(DATA_DIR, { recursive: true });

const sessions = new Map();

function sanitizeUserId(raw) {
  const clean = String(raw || 'owner').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'owner';
}

function getOrCreateSession(rawUserId, autoConnect = true) {
  const userId = sanitizeUserId(rawUserId);
  let sess = sessions.get(userId);
  if (!sess) {
    sess = createTenantSession({ userId, dataDir: DATA_DIR, appBaseUrl: APP_BASE_URL });
    sessions.set(userId, sess);
    if (autoConnect) {
      sess.connect().catch(() => {});
    }
  }
  return sess;
}

function readRequestBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  try {
    const queryUserId = urlObj.searchParams.get('userId');

    if (method === 'GET' && pathname === '/status') {
      const sess = getOrCreateSession(queryUserId || 'owner', true);
      return sendJson(res, 200, {
        ...sess.getStatus(),
        port: PORT,
        appPort: APP_PORT,
        activeTenants: sessions.size,
      });
    }

    if (method === 'GET' && pathname === '/qr') {
      const sess = getOrCreateSession(queryUserId || 'owner', true);
      const png = sess.getQrPng();
      if (png) {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Content-Length': png.length,
        });
        return res.end(png);
      }
      const st = sess.getStatus();
      return sendJson(res, 503, {
        ok: false,
        waLoggedIn: st.waLoggedIn,
        waState: st.waState,
        error: st.waLoggedIn ? 'Already logged in' : 'Waiting for WhatsApp QR code...',
      });
    }

    const body = method === 'POST' ? await readRequestBody(req) : {};
    const userId = sanitizeUserId(queryUserId || body.userId || 'owner');

    if (method === 'POST' && pathname === '/open') {
      const sess = getOrCreateSession(userId, true);
      return sendJson(res, 200, sess.getStatus());
    }

    if (method === 'POST' && pathname === '/reset-session') {
      const sess = getOrCreateSession(userId, false);
      const result = await sess.resetSession();
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-direct') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.sendDirectMessage(body.phone, body.message, {
        mentionPhones: body.mentionPhones,
        quotedMessageId: body.quotedMessageId,
        quotedText: body.quotedText,
        quotedFromMe: body.quotedFromMe,
        quotedParticipant: body.quotedParticipant,
      });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/post-status') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.postWhatsAppStatus({
        text: body.text,
        backgroundColor: body.backgroundColor,
        font: body.font,
      });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/create-group') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.createWhatsAppGroup({
        subject: body.subject,
        participantPhones: body.participantPhones,
      });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/group-participants') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.manageGroupParticipants({
        groupId: body.groupId,
        participantPhones: body.participantPhones,
        action: body.action,
      });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-document') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.sendDocumentMessage(body.phone, body);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-poll') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.sendPollMessage(body.phone, body);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-location') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.sendLocationMessage(body.phone, body);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-event') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.sendEventMessage(body.phone, body);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/chat-action') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.performChatAction(body.phone || body.chatId, body.action);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-batch') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.sendBatchMessages(body.targets, body.message);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && (pathname === '/sync-chats' || pathname === '/sync-chat')) {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.flushAllChatsToApp();
      return sendJson(res, result.ok ? 200 : 503, result);
    }

    if (method === 'POST' && pathname === '/fetch-chat-history') {
      const sess = getOrCreateSession(userId, true);
      const result = await sess.fetchChatHistoryOnDemand(
        body.phone || body.chatId || body.jid,
        body.count || 100,
        body.targetDateIso || '',
        body.maxPages
      );
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (method === 'POST' && pathname === '/run-briefing-now') {
      const autoParam = body.automationId ? `&automationId=${encodeURIComponent(body.automationId)}` : '';
      const r = await fetch(
        `${APP_BASE_URL}/api/scheduler/tick?forceBriefing=1&userId=${encodeURIComponent(userId)}${autoParam}`,
        {
          method: 'POST',
          headers: {
            'x-qone-user-id': userId,
            'x-qone-internal': '1',
            'x-qone-internal-secret': INTERNAL_WORKER_SECRET,
          },
        }
      );
      const data = await r.json().catch(() => ({ ok: r.ok }));
      return sendJson(res, r.ok ? 200 : 503, data);
    }

    return sendJson(res, 404, { ok: false, error: `Unknown endpoint ${method} ${pathname}` });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[wa-claw-pool] Multi-tenant Baileys worker listening on http://127.0.0.1:${PORT} (app=${APP_BASE_URL})`);

  // Auto-boot 'owner' + any existing tenant with saved WhatsApp credentials
  getOrCreateSession('owner', true);
  try {
    const tenantsRoot = path.join(DATA_DIR, 'tenants');
    if (fs.existsSync(tenantsRoot)) {
      for (const entry of fs.readdirSync(tenantsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const credsPath = path.join(tenantsRoot, entry.name, 'wa-baileys-auth', 'creds.json');
        if (fs.existsSync(credsPath)) {
          getOrCreateSession(entry.name, true);
        }
      }
    }
  } catch {
    // non-fatal
  }

  // 24/7 Proactive Scheduler Tick across ALL tenants every 60 seconds
  setInterval(async () => {
    try {
      await fetch(`${APP_BASE_URL}/api/scheduler/tick`, {
        method: 'POST',
        headers: { 'x-qone-internal-secret': INTERNAL_WORKER_SECRET },
      });
    } catch {
      // non-fatal
    }
  }, 60_000);
});
