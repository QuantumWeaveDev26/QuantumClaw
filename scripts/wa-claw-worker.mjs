#!/usr/bin/env node
/**
 * Qone Native WhatsApp WebSocket Worker (@whiskeysockets/baileys)
 * - Zero headless Chrome (~50 MB RAM vs 1.2 GB Chrome)
 * - 5-15 second full history sync (all chats, messages, exact Unix timestamps, exact fromMe)
 * - Real DP profile pictures + inline images, videos, voice notes & documents
 * - Sub-1-second real-time replies STRICTLY inside your own "(You)" self-chat
 * - Strict zero-auto-send safety lock: NEVER sends to any other contact or group without explicit command/approval
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = Number(process.env.WA_WORKER_PORT || 3011);
const APP_PORT = Number(process.env.PORT || process.env.APP_PORT || 3010);
const APP_BASE_URL = process.env.APP_BASE_URL || `http://127.0.0.1:${APP_PORT}`;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
const AUTH_DIR = path.join(DATA_DIR, 'wa-baileys-auth');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const WORKSPACE_PATH = path.join(DATA_DIR, 'quantumclaw-state.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });

const STARTED_AT = Date.now();
const logger = pino({ level: 'silent' });

let sock = null;
let waLoggedIn = false;
let waState = 'booting'; // booting | qr_ready | syncing | logged_in | error | offline
let currentQrString = null;
let currentQrPng = null;
let qrCapturedAt = null;
let lastSyncAt = null;
let lastActivityAt = null;
let lastError = null;
let lastDisconnectCode = null;
let reconnectTimer = null;
let resetting = false;
let connecting = false;
let consecutiveCloseCount = 0;

const stats = {
  messagesHandled: 0,
  voiceNotesTranscribed: 0,
  approvalsResolved: 0,
  chatsSynced: 0,
  briefingsSent: 0,
  watchdogRecoveries: 0,
};

let syncProgress = {
  syncing: false,
  done: 0,
  total: 0,
  currentChat: '',
  totalMessagesExtracted: 0,
  startedAt: null,
  finishedAt: null,
};

// In-memory store populated directly from Baileys WebSocket events
const contactsByJid = new Map(); // jid -> { name, notify, verifiedName, phoneNumber, lid }
const lidToPnJid = new Map(); // 123456@lid -> 9198...@s.whatsapp.net
const chatsByJid = new Map(); // jid -> { id, name, phone, isGroup, avatarUrl, lastTimestamp, conversationTimestamp, messages: Map<msgId, msg> }
const groupNamesByJid = new Map();
const groupParticipantsByJid = new Map(); // gid -> string[] of member names
const processedSelfMsgIds = new Set();
const mediaDownloadQueue = [];
let mediaWorkerActive = false;
let flushTimer = null;

function log(msg) {
  console.log(`[wa-claw-baileys ${new Date().toISOString()}] ${msg}`);
}

function normalizePhone(input) {
  return String(input || '').replace(/[^\d]/g, '');
}

function phonesMatch(a, b) {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 10 && nb.length >= 10) return na.slice(-10) === nb.slice(-10);
  return false;
}

function jidToPhone(jid) {
  const clean = String(jid || '').split('@')[0].split(':')[0];
  return normalizePhone(clean);
}

function isIgnorableJid(jid) {
  if (!jid) return true;
  return (
    jid === 'status@broadcast' ||
    jid.endsWith('@broadcast') ||
    jid.endsWith('@newsletter')
  );
}

function registerContactMapping(c) {
  if (!c?.id) return;
  const prev = contactsByJid.get(c.id) || {};
  const merged = {
    name: c.name || prev.name,
    notify: c.notify || prev.notify,
    verifiedName: c.verifiedName || prev.verifiedName,
    phoneNumber: c.phoneNumber || prev.phoneNumber,
    lid: c.lid || prev.lid,
  };
  contactsByJid.set(c.id, merged);

  // Map @lid <-> @s.whatsapp.net so Pavana, Akarsh, Abhilash, etc. NEVER get dropped or duplicated!
  const lid = c.id.endsWith('@lid') ? c.id : c.lid && String(c.lid).endsWith('@lid') ? String(c.lid) : '';
  const pn = c.id.endsWith('@s.whatsapp.net')
    ? c.id
    : c.phoneNumber
      ? `${normalizePhone(c.phoneNumber)}@s.whatsapp.net`
      : '';
  if (lid && pn && normalizePhone(pn).length >= 10) {
    lidToPnJid.set(lid, pn);
    const prevPn = contactsByJid.get(pn) || {};
    contactsByJid.set(pn, {
      ...prevPn,
      name: merged.name || prevPn.name,
      notify: merged.notify || prevPn.notify,
      verifiedName: merged.verifiedName || prevPn.verifiedName,
      lid,
    });
  }
}

function canonicalJid(jid, altJid = '') {
  if (!jid) return '';
  const cleanAlt = String(altJid || '').split(':')[0];
  if (jid.endsWith('@lid')) {
    if (cleanAlt.endsWith('@s.whatsapp.net')) {
      lidToPnJid.set(jid, cleanAlt);
      return cleanAlt;
    }
    const mapped = lidToPnJid.get(jid);
    if (mapped) return mapped;
  }
  return String(jid).split(':')[0];
}

function isSelfJid(jid) {
  if (!jid || !sock?.user) return false;
  const myPhone = jidToPhone(sock.user.id);
  const targetPhone = jidToPhone(jid);
  const myLid = sock.user.lid ? String(sock.user.lid).split(':')[0] : '';
  const cleanJid = String(jid).split(':')[0];
  if (myLid && cleanJid === myLid) return true;
  if (myPhone && targetPhone && phonesMatch(myPhone, targetPhone) && !jid.endsWith('@g.us')) {
    return true;
  }
  return false;
}

function readWorkspaceLocal() {
  try {
    if (!fs.existsSync(WORKSPACE_PATH)) return null;
    return JSON.parse(fs.readFileSync(WORKSPACE_PATH, 'utf-8'));
  } catch {
    return null;
  }
}

async function fetchJson(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err), data: null };
  } finally {
    clearTimeout(timer);
  }
}

function isMaskedOrPhoneName(name) {
  const n = String(name || '').trim();
  if (!n) return true;
  if (/^\+?[\d\s\-()∙•·*]+$/.test(n)) return true;
  return false;
}

function resolveChatName(jid, fallbackName = '') {
  if (isSelfJid(jid)) {
    const ws = readWorkspaceLocal();
    const owner = ws?.settings?.ownerName || sock?.user?.name || 'Me';
    return `${owner} (You)`;
  }
  if (jid.endsWith('@g.us')) {
    return groupNamesByJid.get(jid) || fallbackName || jid.split('@')[0];
  }
  const c = contactsByJid.get(jid);
  const lidAlt = c?.lid ? contactsByJid.get(c.lid) : undefined;
  const pnAlt = lidToPnJid.get(jid) ? contactsByJid.get(lidToPnJid.get(jid)) : undefined;
  const candidates = [
    c?.name,
    pnAlt?.name,
    lidAlt?.name,
    c?.verifiedName,
    pnAlt?.verifiedName,
    c?.notify,
    pnAlt?.notify,
    fallbackName,
  ];
  for (const cand of candidates) {
    if (cand && !isMaskedOrPhoneName(cand)) return String(cand).trim();
  }
  const phone = jidToPhone(lidToPnJid.get(jid) || jid);
  return phone ? `+${phone}` : jid.split('@')[0];
}

function chatIdFromJid(jid) {
  if (jid.endsWith('@g.us')) {
    return `group-${jid.split('@')[0]}`;
  }
  if (jid.endsWith('@lid')) {
    const mapped = lidToPnJid.get(jid);
    if (mapped) {
      const p = jidToPhone(mapped);
      if (p.length >= 10) return p;
    }
    return `lid-${jid.split('@')[0]}`;
  }
  const phone = jidToPhone(jid);
  return phone.length >= 10 ? phone : `chat-${jid.replace(/[^a-zA-Z0-9]+/g, '-')}`;
}

function unwrapMessageContent(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  if (m.editedMessage?.message) m = m.editedMessage.message;
  if (m.protocolMessage?.editedMessage) m = m.protocolMessage.editedMessage;
  return m;
}

function extractMessageInfo(waMsg) {
  const content = unwrapMessageContent(waMsg?.message);
  if (!content) return null;

  // Skip protocol/reaction/receipt internal frames
  if (
    content.protocolMessage ||
    content.reactionMessage ||
    content.senderKeyDistributionMessage ||
    content.messageContextInfo && Object.keys(content).length === 1
  ) {
    return null;
  }

  let body = '';
  let mediaType = undefined;
  let fileName = undefined;
  let isVoiceNote = false;
  let hasDownloadableMedia = false;

  if (typeof content.conversation === 'string') {
    body = content.conversation.trim();
  } else if (content.extendedTextMessage?.text) {
    body = String(content.extendedTextMessage.text).trim();
  } else if (content.imageMessage) {
    mediaType = 'image';
    hasDownloadableMedia = true;
    const cap = String(content.imageMessage.caption || '').trim();
    body = cap || '[Photo]';
  } else if (content.videoMessage) {
    mediaType = 'video';
    hasDownloadableMedia = true;
    const cap = String(content.videoMessage.caption || '').trim();
    body = cap || '[Video]';
  } else if (content.audioMessage) {
    mediaType = 'audio';
    hasDownloadableMedia = true;
    isVoiceNote = Boolean(content.audioMessage.ptt);
    body = isVoiceNote ? '[Voice message]' : '[Audio]';
  } else if (content.documentMessage) {
    mediaType = 'document';
    hasDownloadableMedia = true;
    fileName = String(content.documentMessage.fileName || content.documentMessage.title || 'Document').trim();
    const cap = String(content.documentMessage.caption || '').trim();
    body = cap ? `${cap} (${fileName})` : `[Document: ${fileName}]`;
  } else if (content.stickerMessage) {
    mediaType = 'sticker';
    hasDownloadableMedia = true;
    body = '[Sticker]';
  } else if (content.locationMessage) {
    body = `[Location: ${content.locationMessage.name || content.locationMessage.address || 'Shared location'}]`;
  } else if (content.contactMessage) {
    body = `[Contact: ${content.contactMessage.displayName || 'Shared contact'}]`;
  } else if (content.pollCreationMessage || content.pollCreationMessageV3) {
    const p = content.pollCreationMessage || content.pollCreationMessageV3;
    body = `[Poll: ${p.name || 'Poll'}]`;
  } else if (content.templateMessage) {
    const hydrated =
      content.templateMessage.hydratedTemplate ||
      content.templateMessage.hydratedFourRowTemplate ||
      {};
    body = String(hydrated.hydratedContentText || hydrated.hydratedTitleText || '[Template message]').trim();
  } else if (content.interactiveMessage) {
    const im = content.interactiveMessage;
    body = String(im.body?.text || im.header?.title || im.footer?.text || '[Interactive message]').trim();
  } else if (content.buttonsMessage) {
    body = String(content.buttonsMessage.contentText || content.buttonsMessage.text || '[Button message]').trim();
  } else if (content.listMessage) {
    body = String(content.listMessage.description || content.listMessage.title || '[List message]').trim();
  } else if (content.albumMessage) {
    body = '[Photo Album]';
  }

  if (!body) return null;

  const rawTs = waMsg.messageTimestamp;
  const tsSec =
    typeof rawTs === 'number'
      ? rawTs
      : typeof rawTs === 'object' && rawTs !== null && typeof rawTs.toNumber === 'function'
        ? rawTs.toNumber()
        : Number(rawTs || 0);
  const timestamp = tsSec > 1_000_000_000 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

  // Resolve real sender name, phone & cached DP avatar for group messages
  let resolvedSenderName = waMsg.pushName || undefined;
  let resolvedSenderPhone = undefined;
  let resolvedSenderAvatar = undefined;
  const participantJid = canonicalJid(waMsg.key?.participant, waMsg.key?.participantAlt);
  if (participantJid && !waMsg.key?.fromMe) {
    const contact = contactsByJid.get(participantJid);
    const best = contact?.name || contact?.verifiedName || contact?.notify || waMsg.pushName;
    const pPhone = jidToPhone(participantJid);
    resolvedSenderPhone = pPhone && pPhone.length >= 10 && pPhone.length <= 13 ? pPhone : undefined;
    resolvedSenderName = best ? String(best).trim() : resolvedSenderPhone ? `+${resolvedSenderPhone}` : undefined;
    if (resolvedSenderPhone) {
      const localAv = path.join(AVATARS_DIR, `${resolvedSenderPhone}.jpg`);
      if (fs.existsSync(localAv)) {
        resolvedSenderAvatar = `/api/wa-bridge/media/avatars/${resolvedSenderPhone}.jpg`;
      } else {
        const pChat = chatsByJid.get(`${resolvedSenderPhone}@s.whatsapp.net`);
        if (pChat?.avatarUrl) resolvedSenderAvatar = pChat.avatarUrl;
      }
    }
  }

  return {
    id: waMsg.key?.id || `${tsSec}-${Math.random().toString(36).slice(2, 8)}`,
    direction: waMsg.key?.fromMe ? 'outbound' : 'inbound',
    body,
    timestamp,
    senderName: resolvedSenderName,
    senderPhone: resolvedSenderPhone,
    senderAvatarUrl: resolvedSenderAvatar,
    isVoiceNote: isVoiceNote || undefined,
    mediaType,
    fileName,
    hasDownloadableMedia,
    rawMsg: hasDownloadableMedia ? waMsg : null,
  };
}

function getExtForMedia(mediaType, fileName, mimetype = '') {
  if (fileName && path.extname(fileName)) return path.extname(fileName).toLowerCase();
  const mime = String(mimetype || '').toLowerCase();
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg';
  if (mime.includes('mp4')) return '.mp4';
  if (mime.includes('ogg') || mime.includes('opus')) return '.ogg';
  if (mime.includes('mpeg')) return '.mp3';
  if (mime.includes('pdf')) return '.pdf';
  if (mediaType === 'image') return '.jpg';
  if (mediaType === 'sticker') return '.webp';
  if (mediaType === 'video') return '.mp4';
  if (mediaType === 'audio') return '.ogg';
  return '.bin';
}

function enqueueMediaDownload(jid, msgEntry, waMsg) {
  if (!waMsg || !msgEntry?.mediaType) return;
  if (mediaDownloadQueue.length > 250) return; // keep queue bounded for speed
  mediaDownloadQueue.push({ jid, msgEntry, waMsg });
  if (!mediaWorkerActive) {
    processMediaQueue().catch(() => {});
  }
}

async function processMediaQueue() {
  if (mediaWorkerActive) return;
  mediaWorkerActive = true;
  try {
    while (mediaDownloadQueue.length > 0 && waLoggedIn && sock) {
      const item = mediaDownloadQueue.shift();
      if (!item) continue;
      const { jid, msgEntry, waMsg } = item;
      try {
        const content = unwrapMessageContent(waMsg.message);
        const mediaObj =
          content?.imageMessage ||
          content?.videoMessage ||
          content?.audioMessage ||
          content?.documentMessage ||
          content?.stickerMessage;
        const fileLen = Number(mediaObj?.fileLength || 0);
        if (fileLen > 15 * 1024 * 1024) continue; // skip > 15 MB files

        const ext = getExtForMedia(msgEntry.mediaType, msgEntry.fileName, mediaObj?.mimetype);
        const safeId = String(msgEntry.id).replace(/[^a-zA-Z0-9_-]/g, '');
        const fname = `${safeId}${ext}`;
        const outPath = path.join(MEDIA_DIR, fname);

        if (!fs.existsSync(outPath)) {
          const buf = await downloadMediaMessage(
            waMsg,
            'buffer',
            {},
            { logger, reuploadRequest: sock.updateMediaMessage }
          );
          if (buf && buf.length > 0) {
            fs.writeFileSync(outPath, buf);
          }
        }
        if (fs.existsSync(outPath)) {
          msgEntry.mediaUrl = `/api/wa-bridge/media/${fname}`;
          const chat = chatsByJid.get(jid);
          if (chat && chat.messages.has(msgEntry.id)) {
            chat.messages.get(msgEntry.id).mediaUrl = msgEntry.mediaUrl;
            scheduleFlushToApp();
          }
        }
      } catch {
        // media may be expired on WhatsApp CDN; leave text label gracefully
      }
    }
  } finally {
    mediaWorkerActive = false;
  }
}

function ensureChatRecord(jid, extra = {}) {
  let rec = chatsByJid.get(jid);
  if (!rec) {
    const isGroup = jid.endsWith('@g.us');
    const rawDigits = isGroup ? '' : jidToPhone(jid);
    const phone = jid.endsWith('@lid')
      ? (lidToPnJid.get(jid) ? jidToPhone(lidToPnJid.get(jid)) : '')
      : rawDigits.length <= 13
        ? rawDigits
        : '';
    rec = {
      jid,
      id: chatIdFromJid(jid),
      name: resolveChatName(jid, extra.name || ''),
      phone,
      isGroup,
      avatarUrl: extra.avatarUrl || '',
      conversationTimestamp: Number(extra.conversationTimestamp || 0),
      pinned: Boolean(extra.pinned),
      messages: new Map(),
    };
    chatsByJid.set(jid, rec);
  } else {
    if (extra.name && (!rec.name || rec.name.startsWith('+'))) {
      rec.name = resolveChatName(jid, extra.name);
    }
    if (!rec.phone && jid.endsWith('@lid') && lidToPnJid.get(jid)) {
      rec.phone = jidToPhone(lidToPnJid.get(jid));
    }
    if (extra.conversationTimestamp && Number(extra.conversationTimestamp) > rec.conversationTimestamp) {
      rec.conversationTimestamp = Number(extra.conversationTimestamp);
    }
    if (extra.pinned) rec.pinned = true;
  }
  return rec;
}

function ingestWhatsAppMessage(waMsg, { queueMedia = false } = {}) {
  const rawJid = waMsg?.key?.remoteJid;
  if (!rawJid || isIgnorableJid(rawJid)) return null;
  const jid = canonicalJid(rawJid, waMsg?.key?.remoteJidAlt);
  if (!jid || isIgnorableJid(jid)) return null;

  const info = extractMessageInfo(waMsg);
  if (!info) return null;

  const rec = ensureChatRecord(jid, {
    name: !waMsg.key?.fromMe && !jid.endsWith('@g.us') ? waMsg.pushName : undefined,
  });

  const tsSec = Math.floor(Date.parse(info.timestamp) / 1000);
  if (tsSec > rec.conversationTimestamp) {
    rec.conversationTimestamp = tsSec;
  }

  const stored = {
    id: info.id,
    direction: info.direction,
    body: info.body,
    timestamp: info.timestamp,
    senderName: info.senderName,
    senderPhone: info.senderPhone,
    senderAvatarUrl: info.senderAvatarUrl,
    isVoiceNote: info.isVoiceNote,
    mediaType: info.mediaType,
    fileName: info.fileName,
    mediaUrl: rec.messages.get(info.id)?.mediaUrl,
  };
  rec.messages.set(info.id, stored);

  if (queueMedia && info.hasDownloadableMedia && !stored.mediaUrl) {
    enqueueMediaDownload(jid, stored, waMsg);
  }

  return { rec, msg: stored, info };
}

function scheduleFlushToApp(delayMs = 1500) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushAllChatsToApp().catch((err) => log(`Flush error: ${err?.message || err}`));
  }, delayMs);
}

const AVATARS_DIR = path.join(MEDIA_DIR, 'avatars');
fs.mkdirSync(AVATARS_DIR, { recursive: true });

async function fetchAndCacheAvatarLocally(jid, chatId) {
  if (!sock || !waLoggedIn) return null;
  try {
    const remoteUrl = await sock.profilePictureUrl(jid, 'image');
    if (!remoteUrl) return null;
    const res = await fetch(remoteUrl);
    if (!res.ok) return remoteUrl;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100) return remoteUrl;
    const safeId = String(chatId).replace(/[^a-zA-Z0-9_-]/g, '');
    const fname = `${safeId}.jpg`;
    fs.writeFileSync(path.join(AVATARS_DIR, fname), buf);
    return `/api/wa-bridge/media/avatars/${fname}`;
  } catch {
    return null;
  }
}

const CONTACTS_CACHE_PATH = path.join(DATA_DIR, 'baileys-contacts.json');

function loadContactsCache() {
  try {
    if (!fs.existsSync(CONTACTS_CACHE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(CONTACTS_CACHE_PATH, 'utf-8'));
    for (const [jid, val] of Object.entries(raw || {})) {
      contactsByJid.set(jid, val);
    }
  } catch {
    // ignore
  }
}

function saveContactsCache() {
  try {
    const obj = Object.fromEntries(contactsByJid.entries());
    fs.writeFileSync(CONTACTS_CACHE_PATH, JSON.stringify(obj), 'utf-8');
  } catch {
    // ignore
  }
}

loadContactsCache();

async function fetchAllWorkspaceAvatars() {
  if (!sock || !waLoggedIn) return { ok: false, updated: 0 };
  const ws = readWorkspaceLocal();
  if (!ws || !Array.isArray(ws.chats)) return { ok: false, updated: 0 };

  // 1. Build name -> phone / group JID lookup from Baileys contacts, groups & existing phone chats
  const nameToPhone = new Map();
  for (const [jid, c] of contactsByJid.entries()) {
    if (!jid.endsWith('@s.whatsapp.net')) continue;
    const phone = jidToPhone(jid);
    const nm = (c?.name || c?.verifiedName || c?.notify || '').trim().toLowerCase();
    if (nm && phone.length >= 10 && phone.length <= 13) nameToPhone.set(nm, phone);
  }
  for (const c of ws.chats) {
    const phone = normalizePhone(c.phone || '');
    const nm = (c.name || '').trim().toLowerCase();
    if (nm && phone.length >= 10 && phone.length <= 13 && !nameToPhone.has(nm)) {
      nameToPhone.set(nm, phone);
    }
  }
  const nameToGroupJid = new Map();
  for (const [gid, subject] of groupNamesByJid.entries()) {
    if (subject) nameToGroupJid.set(subject.trim().toLowerCase(), gid);
  }

  // 2. Backfill missing phones/group JIDs on legacy slug chats & merge exact-name duplicates
  const byMergedKey = new Map();
  let mergedCount = 0;
  for (const chat of ws.chats) {
    const lowerName = (chat.name || '').trim().toLowerCase();
    if (!chat.phone && !chat.isGroup) {
      if (nameToGroupJid.has(lowerName)) {
        const gid = nameToGroupJid.get(lowerName);
        chat.isGroup = true;
        chat.id = `group-${gid.split('@')[0]}`;
      } else if (nameToPhone.has(lowerName)) {
        chat.phone = nameToPhone.get(lowerName);
      }
    }

    const dedupeKey =
      chat.isGroup && chat.id.startsWith('group-')
        ? chat.id
        : chat.phone && normalizePhone(chat.phone).length >= 10
          ? normalizePhone(chat.phone)
          : chat.id;

    const existing = byMergedKey.get(dedupeKey);
    if (!existing) {
      byMergedKey.set(dedupeKey, chat);
    } else {
      mergedCount++;
      if (!existing.avatarUrl && chat.avatarUrl) existing.avatarUrl = chat.avatarUrl;
      if (existing.name.startsWith('+') && !chat.name.startsWith('+')) existing.name = chat.name;
      const msgMap = new Map((existing.messages || []).map((m) => [m.id, m]));
      for (const m of chat.messages || []) {
        if (!msgMap.has(m.id)) msgMap.set(m.id, m);
      }
      existing.messages = Array.from(msgMap.values())
        .sort((a, b) => Date.parse(a.timestamp || '0') - Date.parse(b.timestamp || '0'))
        .slice(-2000);
    }
  }
  ws.chats = Array.from(byMergedKey.values());

  // 3. Collect ALL chats with a resolvable JID that don't have a local cached DP yet
  const targets = [];
  for (const chat of ws.chats) {
    if (chat.avatarUrl && chat.avatarUrl.startsWith('/api/wa-bridge/media/avatars/')) continue;
    const digits = normalizePhone(chat.phone || chat.id);
    let jid = '';
    if (chat.isGroup && chat.id.startsWith('group-')) {
      jid = `${chat.id.slice(6)}@g.us`;
    } else if (digits.length >= 10 && digits.length <= 13) {
      jid = `${digits}@s.whatsapp.net`;
    }
    if (jid) targets.push({ chat, jid });
  }

  let updated = 0;
  for (let i = 0; i < Math.min(targets.length, 300); i += 8) {
    if (!sock || !waLoggedIn) break;
    const slice = targets.slice(i, i + 8);
    await Promise.all(
      slice.map(async ({ chat, jid }) => {
        const localUrl = await fetchAndCacheAvatarLocally(jid, chat.id);
        if (localUrl) {
          chat.avatarUrl = localUrl;
          updated++;
        }
      })
    );
  }

  if (updated > 0 || mergedCount > 0) {
    const avatarByChatId = new Map(ws.chats.filter((c) => c.avatarUrl).map((c) => [c.id, c.avatarUrl]));
    const avatarByName = new Map(
      ws.chats.filter((c) => c.avatarUrl).map((c) => [c.name.trim().toLowerCase(), c.avatarUrl])
    );
    for (const m of ws.matters || []) {
      const av = avatarByChatId.get(m.chatId) || avatarByName.get((m.chatName || '').trim().toLowerCase());
      if (av) m.avatarUrl = av;
    }
    fs.writeFileSync(WORKSPACE_PATH, JSON.stringify(ws, null, 2), 'utf-8');
    log(
      `Cached ${updated} real WhatsApp DP avatars locally (merged ${mergedCount} duplicate rows, total valid targets=${targets.length}).`
    );
  }
  return { ok: true, updated, mergedCount, totalTargets: targets.length };
}

async function fetchProfilePicturesInBackground(jids) {
  if (!sock || !waLoggedIn) return;
  let updated = 0;
  for (const jid of jids.slice(0, 150)) {
    if (!sock || !waLoggedIn) break;
    if (isIgnorableJid(jid)) continue;
    const rec = chatsByJid.get(jid);
    if (!rec || (rec.avatarUrl && rec.avatarUrl.startsWith('/api/wa-bridge/media/avatars/'))) continue;
    const localUrl = await fetchAndCacheAvatarLocally(jid, rec.id);
    if (localUrl) {
      rec.avatarUrl = localUrl;
      updated++;
    }
  }
  if (updated > 0) {
    log(`Fetched & cached ${updated} real WhatsApp profile pictures (DPs).`);
    scheduleFlushToApp(800);
  }
}

async function fetchGroupSubjectsInBackground() {
  if (!sock || !waLoggedIn) return;
  try {
    const groups = await sock.groupFetchAllParticipating();
    let count = 0;
    for (const [gid, meta] of Object.entries(groups || {})) {
      if (meta?.subject) {
        groupNamesByJid.set(gid, meta.subject);
        const rec = chatsByJid.get(gid);
        if (rec) rec.name = meta.subject;
        count++;
      }
      if (Array.isArray(meta?.participants) && meta.participants.length > 0) {
        const memberNames = meta.participants
          .map((p) => {
            if (isSelfJid(p.id)) return 'You';
            const c = contactsByJid.get(p.id);
            const nm = c?.name || c?.verifiedName || c?.notify;
            if (nm) return String(nm).trim();
            const ph = jidToPhone(p.id);
            return ph ? `+${ph}` : '';
          })
          .filter(Boolean);
        groupParticipantsByJid.set(gid, memberNames);
      }
    }
    if (count > 0) {
      log(`Resolved ${count} WhatsApp group names.`);
      scheduleFlushToApp(800);
    }
  } catch {
    // non-fatal
  }
}

async function flushAllChatsToApp() {
  const ws = readWorkspaceLocal();
  const blockedSet = new Set(
    (ws?.chats || []).filter((c) => c.permission === 'blocked').map((c) => c.id)
  );

  // Filter out empty ghost chats with 0 messages & no conversationTimestamp so they never crowd out real chats!
  const sorted = Array.from(chatsByJid.values())
    .filter((rec) => {
      if (isIgnorableJid(rec.jid)) return false;
      if (blockedSet.has(rec.id)) return false;
      if (rec.messages.size === 0 && !rec.conversationTimestamp) return false;
      return true;
    })
    .sort((a, b) => {
      const aSelf = isSelfJid(a.jid) ? 1 : 0;
      const bSelf = isSelfJid(b.jid) ? 1 : 0;
      if (aSelf !== bSelf) return bSelf - aSelf;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aHasMsg = a.messages.size > 0 ? 1 : 0;
      const bHasMsg = b.messages.size > 0 ? 1 : 0;
      if (aHasMsg !== bHasMsg) return bHasMsg - aHasMsg;
      return (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0);
    });

  const payloadChats = sorted.map((rec, idx) => {
    const msgs = Array.from(rec.messages.values()).sort(
      (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
    );
    const latest = msgs[msgs.length - 1];
    const fallbackTs = rec.conversationTimestamp
      ? new Date(rec.conversationTimestamp * 1000).toISOString()
      : '1970-01-01T00:00:00.000Z';
    return {
      id: rec.id,
      name: resolveChatName(rec.jid, rec.name),
      phone: rec.phone,
      isGroup: rec.isGroup,
      avatarUrl: rec.avatarUrl || undefined,
      participants: rec.isGroup ? groupParticipantsByJid.get(rec.jid) || undefined : undefined,
      inboxOrder: idx,
      lastMessage: latest?.body || '',
      lastDirection: latest?.direction || 'inbound',
      lastTimestamp: latest?.timestamp || fallbackTs,
      fullHistory: msgs.length > 0,
      messages: msgs.slice(-500),
    };
  });

  // Build full saved address-book contacts list from contactsByJid (so Qone knows EVERY saved number!)
  const contactsMap = new Map();
  for (const [jid, c] of contactsByJid.entries()) {
    if (jid.endsWith('@g.us')) continue;
    const resolved = canonicalJid(jid);
    const phone = resolved.endsWith('@s.whatsapp.net') ? jidToPhone(resolved) : normalizePhone(c?.phoneNumber || '');
    const bestName =
      (c?.name && !isMaskedOrPhoneName(c.name) ? c.name.trim() : '') ||
      (c?.verifiedName && !isMaskedOrPhoneName(c.verifiedName) ? c.verifiedName.trim() : '') ||
      (c?.notify && !isMaskedOrPhoneName(c.notify) ? c.notify.trim() : '');
    if (phone.length >= 10 && phone.length <= 13 && bestName) {
      contactsMap.set(phone, bestName);
    }
  }
  const payloadContacts = Array.from(contactsMap.entries()).map(([phone, name]) => ({ phone, name }));

  if (payloadChats.length === 0 && payloadContacts.length === 0) return { ok: true, syncedCount: 0 };

  const res = await fetchJson(
    `${APP_BASE_URL}/api/wa-bridge/sync`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chats: payloadChats, contacts: payloadContacts }),
    },
    30000
  );

  lastSyncAt = new Date().toISOString();
  stats.chatsSynced = payloadChats.length;
  const totalMsgs = payloadChats.reduce((acc, c) => acc + c.messages.length, 0);
  syncProgress = {
    syncing: false,
    done: payloadChats.length,
    total: payloadChats.length,
    currentChat: '',
    totalMessagesExtracted: totalMsgs,
    startedAt: syncProgress.startedAt || lastSyncAt,
    finishedAt: lastSyncAt,
  };
  log(`Flushed ${payloadChats.length} chats (${totalMsgs} messages) to /api/wa-bridge/sync (ok=${res.ok}).`);
  return { ok: res.ok, syncedCount: payloadChats.length, totalMessages: totalMsgs, result: res.data };
}

async function transcribeVoiceNoteWithSarvam(audioBuffer, sarvamApiKey) {
  if (!sarvamApiKey || !audioBuffer || audioBuffer.length < 100) return null;

  let uploadBuffer = audioBuffer;
  let uploadName = 'voice-note.ogg';
  let uploadMime = 'audio/ogg';

  const tmpIn = path.join(DATA_DIR, `vn-${Date.now()}.ogg`);
  const tmpOut = path.join(DATA_DIR, `vn-${Date.now()}.wav`);
  try {
    fs.writeFileSync(tmpIn, audioBuffer);
    await execFileAsync('ffmpeg', ['-y', '-i', tmpIn, '-ar', '16000', '-ac', '1', tmpOut], {
      timeout: 15000,
    });
    if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 100) {
      uploadBuffer = fs.readFileSync(tmpOut);
      uploadName = 'voice-note.wav';
      uploadMime = 'audio/wav';
    }
  } catch {
    // fallback to raw ogg
  } finally {
    try {
      if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // ignore
    }
  }

  const form = new FormData();
  form.append('file', new Blob([uploadBuffer], { type: uploadMime }), uploadName);
  form.append('model', 'saaras:v3');
  form.append('language_code', 'unknown');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: { 'api-subscription-key': sarvamApiKey },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    const transcript = (json?.transcript || json?.text || '').trim();
    if (transcript) {
      stats.voiceNotesTranscribed++;
      log(`Transcribed self-chat voice note (${transcript.length} chars).`);
    }
    return transcript || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function handleSelfChatCommand(waMsg, info) {
  const jid = waMsg?.key?.remoteJid;
  // HARD SAFETY LOCK: ONLY respond inside the owner's own "(You)" self-chat!
  if (!jid || !isSelfJid(jid) || !waMsg.key?.fromMe) return;
  if (processedSelfMsgIds.has(info.id)) return;
  processedSelfMsgIds.add(info.id);

  // Never reply to our own Qone responses
  if (info.body.startsWith('⚡ Qone:') || info.body.startsWith('[Qone]')) return;

  // Never reply to historical messages older than 2 minutes
  const ageMs = Date.now() - Date.parse(info.timestamp);
  if (ageMs > 2 * 60 * 1000) return;

  let promptText = info.body;
  let isVoiceNote = false;

  // Handle voice note in self-chat
  if (info.isVoiceNote) {
    const ws = readWorkspaceLocal();
    const sarvamKey = process.env.SARVAM_API_KEY || ws?.settings?.sarvamApiKey || '';
    if (sarvamKey && sock) {
      try {
        const audioBuf = await downloadMediaMessage(
          waMsg,
          'buffer',
          {},
          { logger, reuploadRequest: sock.updateMediaMessage }
        );
        const transcript = await transcribeVoiceNoteWithSarvam(audioBuf, sarvamKey);
        if (transcript) {
          promptText = transcript;
          isVoiceNote = true;
        }
      } catch {
        // ignore download error
      }
    }
    if (!isVoiceNote) return;
  }

  log(`Self-chat command received: "${promptText.slice(0, 80)}"`);
  const agentRes = await fetchJson(
    `${APP_BASE_URL}/api/agent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: promptText,
        senderName: resolveChatName(jid),
        senderPhone: jidToPhone(jid),
        source: 'self_chat',
        isVoiceNote,
      }),
    },
    30000
  );

  const reply =
    agentRes.data?.reply ||
    agentRes.data?.message ||
    agentRes.data?.text ||
    (agentRes.ok ? '' : `Agent temporarily unavailable (${agentRes.status}).`);

  if (reply && sock && waLoggedIn) {
    await sock.sendMessage(jid, { text: `⚡ Qone: ${reply}` });
    stats.messagesHandled++;
    lastActivityAt = new Date().toISOString();
    log(`Replied instantly in (You) self-chat (${reply.length} chars).`);
  }
}

async function sendDirectMessage(phone, message) {
  // If Baileys is mid-reconnect (booting), wait up to 10 seconds for the WebSocket to come back online
  if ((!sock || !waLoggedIn) && waState === 'booting') {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && (!sock || !waLoggedIn)) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!sock || !waLoggedIn) throw new Error('WhatsApp is not connected yet');
  let cleanPhone = normalizePhone(phone);
  if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
  const text = String(message || '').trim();
  if (!cleanPhone) throw new Error('Valid phone number is required');
  if (!text) throw new Error('Message text is required');

  const jid = `${cleanPhone}@s.whatsapp.net`;
  await sock.sendMessage(jid, { text });
  lastActivityAt = new Date().toISOString();
  log(`Sent WhatsApp message to ${cleanPhone} (${text.length} chars).`);
  return { ok: true, phone: cleanPhone, sentAt: lastActivityAt };
}

async function connectBaileys() {
  if (resetting || connecting) return;
  connecting = true;
  try {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    // Strictly tear down any previous socket so two sockets NEVER fight over the same session
    if (sock) {
      try {
        sock.ev.removeAllListeners();
        sock.end(undefined);
      } catch {
        // ignore
      }
      sock = null;
    }

    waState = 'booting';
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1015901307] }));

    const currentSock = makeWASocket({
      version,
      auth: state,
      logger,
      browser: Browsers.macOS('Desktop'),
      syncFullHistory: true,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      keepAliveIntervalMs: 25000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 2000,
    });
    sock = currentSock;

    currentSock.ev.on('creds.update', saveCreds);

    currentSock.ev.on('connection.update', async (update) => {
      if (sock !== currentSock) return; // ignore stale socket events
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        currentQrString = qr;
        currentQrPng = await QRCode.toBuffer(qr, {
          type: 'png',
          width: 340,
          margin: 2,
          color: { dark: '#111827', light: '#FFFFFF' },
        });
        qrCapturedAt = new Date().toISOString();
        waLoggedIn = false;
        waState = 'qr_ready';
        log('Native QR code generated and ready to scan.');
      }

      if (connection === 'open') {
        waLoggedIn = true;
        waState = 'logged_in';
        currentQrString = null;
        currentQrPng = null;
        lastError = null;
        lastDisconnectCode = null;
        consecutiveCloseCount = 0;
        lastActivityAt = new Date().toISOString();
        log(`Connected to WhatsApp natively as ${currentSock?.user?.id || 'linked device'}!`);

        // Resolve group subjects & cache real DPs locally for all chats
        fetchGroupSubjectsInBackground().catch(() => {});
        setTimeout(() => {
          fetchAllWorkspaceAvatars().catch(() => {});
          const topJids = Array.from(chatsByJid.values())
            .sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0))
            .map((c) => c.jid);
          fetchProfilePicturesInBackground(topJids).catch(() => {});
        }, 3000);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        lastDisconnectCode = statusCode ?? null;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        const isReplaced = statusCode === DisconnectReason.connectionReplaced || statusCode === 440;
        const shouldReconnect = !isLoggedOut && !resetting;
        waLoggedIn = false;
        waState = shouldReconnect ? 'booting' : 'qr_ready';
        consecutiveCloseCount++;
        log(`Connection closed (code=${statusCode}, consecutive=${consecutiveCloseCount}). Reconnecting=${shouldReconnect}`);

        if (isLoggedOut) {
          // Clear stale auth so a fresh QR is generated immediately
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          fs.mkdirSync(AUTH_DIR, { recursive: true });
          if (!resetting) {
            setTimeout(() => connectBaileys(), 2000);
          }
        } else if (shouldReconnect) {
          const delayMs = isReplaced
            ? Math.min(30000, 8000 * consecutiveCloseCount)
            : Math.min(15000, 3000 * Math.min(consecutiveCloseCount, 5));
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            stats.watchdogRecoveries++;
            connectBaileys();
          }, delayMs);
        }
      }
    });

    // Baileys v7 LID <-> Phone Number real-time mapping event!
    sock.ev.on('lid-mapping.update', (mapping) => {
      try {
        const items = Array.isArray(mapping) ? mapping : [mapping];
        for (const item of items) {
          if (item?.lid && item?.pn) {
            const lid = String(item.lid).includes('@') ? String(item.lid) : `${item.lid}@lid`;
            const pn = String(item.pn).includes('@') ? String(item.pn) : `${normalizePhone(item.pn)}@s.whatsapp.net`;
            registerContactMapping({ id: lid, phoneNumber: normalizePhone(pn) });
          }
        }
        saveContactsCache();
      } catch {
        // non-fatal
      }
    });

    // Instant native full history sync directly from WhatsApp servers!
    sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
      syncProgress.syncing = true;
      syncProgress.startedAt = syncProgress.startedAt || new Date().toISOString();

      for (const c of contacts || []) {
        registerContactMapping(c);
      }
      for (const ch of chats || []) {
        if (ch?.lidJid && ch?.pnJid) {
          registerContactMapping({ id: ch.lidJid, phoneNumber: jidToPhone(ch.pnJid), name: ch.name });
        } else if (ch?.id?.endsWith('@lid') && ch?.pnJid) {
          registerContactMapping({ id: ch.id, phoneNumber: jidToPhone(ch.pnJid), name: ch.name });
        }
      }
      saveContactsCache();

      for (const ch of chats || []) {
        if (!ch?.id || isIgnorableJid(ch.id)) continue;
        const resolvedId = canonicalJid(ch.id, ch.pnJid || '');
        ensureChatRecord(resolvedId, {
          name: ch.name || '',
          conversationTimestamp: Number(ch.conversationTimestamp || 0),
          pinned: Boolean(ch.pinned),
        });
      }

      let addedMsgs = 0;
      const recentCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000; // auto-download media from last 14 days
      for (const m of messages || []) {
        const res = ingestWhatsAppMessage(m, { queueMedia: false });
        if (res) {
          addedMsgs++;
          if (res.info.hasDownloadableMedia && Date.parse(res.info.timestamp) >= recentCutoff) {
            enqueueMediaDownload(m.key.remoteJid, res.msg, m);
          }
        }
      }

      log(
        `Native history batch received: ${(chats || []).length} chats, ${(contacts || []).length} contacts, ${addedMsgs} messages.`
      );
      scheduleFlushToApp(1200);

      // Fetch real DPs for the top chats
      const topJids = Array.from(chatsByJid.values())
        .sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0))
        .map((c) => c.jid);
      fetchProfilePicturesInBackground(topJids).catch(() => {});
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts || []) {
        registerContactMapping(c);
      }
      for (const rec of chatsByJid.values()) {
        const refreshed = resolveChatName(rec.jid, rec.name);
        if (refreshed && !isMaskedOrPhoneName(refreshed)) rec.name = refreshed;
      }
      saveContactsCache();
      scheduleFlushToApp(1500);
    });

    sock.ev.on('contacts.update', (updates) => {
      for (const c of updates || []) {
        registerContactMapping(c);
      }
      for (const rec of chatsByJid.values()) {
        const refreshed = resolveChatName(rec.jid, rec.name);
        if (refreshed && !isMaskedOrPhoneName(refreshed)) rec.name = refreshed;
      }
      saveContactsCache();
      scheduleFlushToApp(1500);
    });

    sock.ev.on('chats.upsert', (chats) => {
      for (const ch of chats || []) {
        if (!ch?.id || isIgnorableJid(ch.id)) continue;
        const resolvedId = canonicalJid(ch.id);
        ensureChatRecord(resolvedId, {
          name: ch.name || '',
          conversationTimestamp: Number(ch.conversationTimestamp || 0),
          pinned: Boolean(ch.pinned),
        });
      }
      scheduleFlushToApp(2000);
    });

    // Sub-1-second real-time messages (BOTH syncing into Inbox AND instant self-chat commands!)
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const waMsg of messages || []) {
        const res = ingestWhatsAppMessage(waMsg, { queueMedia: true });
        if (!res) continue;

        // Multi-device self-chat messages from WhatsApp Desktop arrive as type 'append' or 'notify'
        const isSelf = isSelfJid(waMsg?.key?.remoteJid);
        if (type === 'notify' || (type === 'append' && isSelf)) {
          await handleSelfChatCommand(waMsg, res.info).catch((err) =>
            log(`Self-chat command error: ${err?.message || err}`)
          );
        }
      }
      scheduleFlushToApp(800);
    });
  } catch (err) {
    lastError = err?.message || String(err);
    waState = 'error';
    log(`Baileys connect error: ${lastError}`);
  } finally {
    connecting = false;
  }
}

async function resetSession() {
  resetting = true;
  try {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (sock) {
      try {
        await sock.logout().catch(() => {});
      } catch {
        // ignore
      }
      try {
        sock.end(undefined);
      } catch {
        // ignore
      }
      sock = null;
    }
    waLoggedIn = false;
    waState = 'booting';
    currentQrString = null;
    currentQrPng = null;
    chatsByJid.clear();
    contactsByJid.clear();
    lidToPnJid.clear();
    try {
      if (fs.existsSync(CONTACTS_CACHE_PATH)) fs.unlinkSync(CONTACTS_CACHE_PATH);
    } catch {
      // ignore
    }
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    fs.mkdirSync(AUTH_DIR, { recursive: true });
  } finally {
    resetting = false;
  }
  await connectBaileys();
  return { ok: true, waLoggedIn, waState };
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
    if (method === 'GET' && pathname === '/status') {
      return sendJson(res, 200, {
        ok: true,
        running: true,
        engine: 'baileys-native-websocket',
        waLoggedIn,
        waState,
        phone: sock?.user?.id ? jidToPhone(sock.user.id) : '',
        port: PORT,
        appPort: APP_PORT,
        uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
        lastSyncAt,
        lastActivityAt,
        qrCapturedAt,
        lastError,
        lastDisconnectCode,
        stats,
        syncProgress,
      });
    }

    if (method === 'GET' && pathname === '/qr') {
      if (currentQrPng) {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Content-Length': currentQrPng.length,
        });
        return res.end(currentQrPng);
      }
      return sendJson(res, 503, {
        ok: false,
        waLoggedIn,
        waState,
        error: waLoggedIn ? 'Already logged in' : 'Waiting for WhatsApp QR code...',
      });
    }

    if (method === 'POST' && pathname === '/open') {
      if (!sock) await connectBaileys();
      return sendJson(res, 200, { ok: true, waLoggedIn, waState });
    }

    if (method === 'POST' && pathname === '/reset-session') {
      const result = await resetSession();
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-direct') {
      const body = await readRequestBody(req);
      const result = await sendDirectMessage(body.phone, body.message);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && (pathname === '/sync-chats' || pathname === '/sync-chat')) {
      const result = await flushAllChatsToApp();
      return sendJson(res, result.ok ? 200 : 503, result);
    }

    if (method === 'POST' && pathname === '/fetch-avatars') {
      const result = await fetchAllWorkspaceAvatars();
      return sendJson(res, result.ok ? 200 : 503, result);
    }

    if (method === 'POST' && pathname === '/run-briefing-now') {
      const body = await readRequestBody(req);
      const autoParam = body.automationId ? `&automationId=${encodeURIComponent(body.automationId)}` : '';
      // Prefer official Qone Meta WhatsApp Cloud API (+91 91879 51540)
      const metaRes = await fetchJson(
        `${APP_BASE_URL}/api/scheduler/tick?forceBriefing=1${autoParam}`,
        { method: 'POST' },
        30000
      );
      if (metaRes.ok && !metaRes.data?.skipped) {
        stats.briefingsSent++;
        return sendJson(res, 200, { ok: true, channel: 'meta_cloud_qone', result: metaRes.data });
      }
      // Fallback to Baileys only if Meta Cloud API isn't configured
      const ws = readWorkspaceLocal();
      const ownerPhone = normalizePhone(ws?.settings?.ownerPhone || '');
      if (!ownerPhone) return sendJson(res, 400, { ok: false, error: 'Owner phone not configured' });
      const agentRes = await fetchJson(`${APP_BASE_URL}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'morning briefing', source: 'automation' }),
      });
      const text = agentRes.data?.reply || 'No briefing available.';
      const sent = await sendDirectMessage(ownerPhone, text);
      return sendJson(res, 200, { ok: true, channel: 'baileys_fallback', sent });
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    log(`HTTP ${method} ${pathname} error: ${err?.message || err}`);
    return sendJson(res, 500, { ok: false, error: err?.message || 'Internal worker error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  log(`Qone Native Baileys Worker listening on http://127.0.0.1:${PORT} (App API on :${APP_PORT})`);
  connectBaileys();

  // 24/7 Proactive IST Scheduler Tick (every 60s -> fires Morning/Evening briefings, due missions & draft cards via Qone Meta Cloud API)
  setInterval(() => {
    fetchJson(`${APP_BASE_URL}/api/scheduler/tick`, { method: 'POST' }, 25000)
      .then((res) => {
        if (res.ok && Array.isArray(res.data?.actions) && res.data.actions.length > 0) {
          log(`Scheduler tick delivered via Qone: ${res.data.actions.join(', ')}`);
        }
      })
      .catch(() => {});
  }, 60_000);
});

async function shutdown(signal) {
  log(`Received ${signal} — shutting down cleanly...`);
  try {
    server.close();
    if (sock) sock.end(undefined);
  } catch {
    // ignore
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
