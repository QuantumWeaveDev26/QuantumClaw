import fs from 'fs';
import path from 'path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import pino from 'pino';

const logger = pino({ level: 'silent' });

export function normalizePhone(input) {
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

function isMaskedOrPhoneName(name) {
  const n = String(name || '').trim();
  if (!n) return true;
  if (/^\+?[\d\s\-()∙•·*]+$/.test(n)) return true;
  return false;
}

async function fetchJson(url, options = {}, timeoutMs = 25000) {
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

const INTERNAL_WORKER_SECRET =
  process.env.QCLAW_INTERNAL_SECRET ||
  `${process.env.QCLAW_AUTH_SECRET || 'Q1_hmac_secret_2026_v1'}:internal_worker`;

export function createTenantSession({ userId, dataDir, appBaseUrl }) {
  const isOwner = userId === 'owner';
  const tenantRoot = isOwner ? dataDir : path.join(dataDir, 'tenants', userId);
  const authDir = path.join(tenantRoot, 'wa-baileys-auth');
  const workspacePath = isOwner
    ? path.join(dataDir, 'quantumclaw-state.json')
    : path.join(tenantRoot, 'workspace.json');
  const contactsCachePath = path.join(tenantRoot, 'baileys-contacts.json');
  const mediaRoot = isOwner ? path.join(dataDir, 'media') : path.join(dataDir, 'media', userId);
  const avatarsDir = path.join(mediaRoot, 'avatars');
  const mediaUrlPrefix = isOwner ? '/api/wa-bridge/media' : `/api/wa-bridge/media/${userId}`;

  fs.mkdirSync(tenantRoot, { recursive: true });
  fs.mkdirSync(authDir, { recursive: true });
  fs.mkdirSync(mediaRoot, { recursive: true });
  fs.mkdirSync(avatarsDir, { recursive: true });

  const startedAt = Date.now();
  let sock = null;
  let waLoggedIn = false;
  let waState = 'booting';
  let currentQrString = null;
  let currentQrPng = null;
  let qrCapturedAt = null;
  let sawQrThisCycle = false;
  let lastSyncAt = null;
  let lastActivityAt = null;
  let lastError = null;
  let lastDisconnectCode = null;
  let reconnectTimer = null;
  let resetting = false;
  let connecting = false;
  let consecutiveCloseCount = 0;
  let flushTimer = null;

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

  const contactsByJid = new Map();
  const lidToPnJid = new Map();
  const chatsByJid = new Map();
  const archivedJids = new Set();
  const groupNamesByJid = new Map();
  const groupParticipantsByJid = new Map();
  const businessProfileChecked = new Set();
  const historyBackfilledJids = new Set();
  const historyBackfillState = new Map();
  let backfillRunning = false;

  function log(msg) {
    console.log(`[wa-claw:${userId} ${new Date().toISOString()}] ${msg}`);
  }

  function readWorkspaceLocal() {
    try {
      if (!fs.existsSync(workspacePath)) return null;
      return JSON.parse(fs.readFileSync(workspacePath, 'utf-8'));
    } catch {
      return null;
    }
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

    const lid = c.id.endsWith('@lid')
      ? c.id
      : c.lid && String(c.lid).endsWith('@lid')
        ? String(c.lid)
        : '';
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

  function loadContactsCache() {
    try {
      if (!fs.existsSync(contactsCachePath)) return;
      const raw = JSON.parse(fs.readFileSync(contactsCachePath, 'utf-8'));
      for (const [jid, val] of Object.entries(raw || {})) {
        registerContactMapping({ id: jid, ...val });
      }
    } catch {
      // ignore
    }
  }

  function saveContactsCache() {
    try {
      const obj = Object.fromEntries(contactsByJid.entries());
      fs.writeFileSync(contactsCachePath, JSON.stringify(obj), 'utf-8');
    } catch {
      // ignore
    }
  }

  loadContactsCache();

  // Hydrate chatsByJid & archivedJids from persisted workspace on boot so container restarts
  // NEVER wipe in-memory chat history or lose archived threads!
  function hydrateFromWorkspaceOnBoot() {
    try {
      const ws = readWorkspaceLocal();
      if (!ws) return;
      for (const c of ws.contacts || []) {
        const digits = normalizePhone(c?.phone || '');
        if (digits.length >= 10 && digits.length <= 13 && c?.name && !isMaskedOrPhoneName(c.name)) {
          const jid = `${digits}@s.whatsapp.net`;
          if (!contactsByJid.get(jid)?.name) {
            registerContactMapping({ id: jid, name: c.name });
          }
        }
      }
      for (const ch of ws.chats || []) {
        if (!ch?.id) continue;
        let jid = '';
        if (ch.isGroup) {
          const gRaw = String(ch.id).startsWith('group-') ? String(ch.id).slice(6) : String(ch.id);
          jid = gRaw.includes('@') ? gRaw : `${gRaw}@g.us`;
          if (ch.name && !isMaskedOrPhoneName(ch.name)) groupNamesByJid.set(jid, ch.name);
        } else {
          const p = normalizePhone(ch.phone || ch.id);
          if (p.length >= 10 && p.length <= 13) {
            jid = `${p}@s.whatsapp.net`;
          } else if (String(ch.id).startsWith('lid-')) {
            jid = `${String(ch.id).slice(4)}@lid`;
          }
        }
        if (!jid || isIgnorableJid(jid)) continue;
        const tsSec = ch.lastTimestamp ? Math.floor((Date.parse(ch.lastTimestamp) || 0) / 1000) : 0;
        const rec = ensureChatRecord(jid, {
          name: ch.name || '',
          avatarUrl: ch.avatarUrl || '',
          conversationTimestamp: tsSec,
          archived: Boolean(ch.archived),
        });
        if (ch.isBusinessTemplate) rec.isBusinessTemplate = true;
        if (ch.verifiedBusinessName) rec.verifiedBusinessName = ch.verifiedBusinessName;
        for (const m of (ch.messages || []).slice(-2500)) {
          if (!m?.id || !m?.body) continue;
          const tsIso = m.timestamp || ch.lastTimestamp || new Date().toISOString();
          const tsSec = Math.floor((Date.parse(tsIso) || 0) / 1000);
          const mid = String(m.id);
          const isRealWaId =
            !mid.startsWith('sync-') &&
            !mid.includes('-inbound-') &&
            !mid.includes('-outbound-') &&
            !/^\d{10}-[a-z0-9]{1,8}$/.test(mid);
          if (isRealWaId && tsSec > 1_000_000_000 && (!rec.oldestTsSec || tsSec < rec.oldestTsSec)) {
            rec.oldestTsSec = tsSec;
            rec.oldestKey = {
              remoteJid: jid,
              id: mid,
              fromMe: m.direction === 'outbound',
            };
          }
          rec.messages.set(m.id, {
            id: m.id,
            direction: m.direction === 'outbound' ? 'outbound' : 'inbound',
            body: m.body,
            timestamp: tsIso,
            ...(m.senderName ? { senderName: m.senderName } : {}),
            ...(m.senderPhone ? { senderPhone: m.senderPhone } : {}),
            ...(m.isVoiceNote ? { isVoiceNote: true } : {}),
            ...(m.isBusinessTemplate ? { isBusinessTemplate: true } : {}),
            ...(m.mediaType ? { mediaType: m.mediaType } : {}),
            ...(m.fileName ? { fileName: m.fileName } : {}),
          });
        }
      }
      if (chatsByJid.size > 0) {
        log(`Hydrated ${chatsByJid.size} chats (${archivedJids.size} archived) & ${contactsByJid.size} contacts from disk.`);
      }
    } catch {
      // non-fatal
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
    if (jid.endsWith('@g.us')) return `group-${jid.split('@')[0]}`;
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
    if (
      content.protocolMessage ||
      content.reactionMessage ||
      content.senderKeyDistributionMessage ||
      (content.messageContextInfo && Object.keys(content).length === 1)
    ) {
      return null;
    }

    let body = '';
    let mediaType;
    let fileName;
    let isVoiceNote = false;
    let isBusinessTemplate = false;

    if (typeof content.conversation === 'string') {
      body = content.conversation.trim();
    } else if (content.extendedTextMessage?.text) {
      body = String(content.extendedTextMessage.text).trim();
    } else if (content.imageMessage) {
      mediaType = 'image';
      body = String(content.imageMessage.caption || '').trim() || '[Photo]';
    } else if (content.videoMessage) {
      mediaType = 'video';
      body = String(content.videoMessage.caption || '').trim() || '[Video]';
    } else if (content.audioMessage) {
      mediaType = 'audio';
      isVoiceNote = Boolean(content.audioMessage.ptt);
      body = isVoiceNote ? '[Voice message]' : '[Audio]';
    } else if (content.documentMessage) {
      mediaType = 'document';
      fileName = String(content.documentMessage.fileName || content.documentMessage.title || 'Document').trim();
      const cap = String(content.documentMessage.caption || '').trim();
      body = cap ? `${cap} (${fileName})` : `[Document: ${fileName}]`;
    } else if (content.stickerMessage) {
      mediaType = 'sticker';
      body = '[Sticker]';
    } else if (content.locationMessage) {
      body = `[Location: ${content.locationMessage.name || content.locationMessage.address || 'Shared location'}]`;
    } else if (content.contactMessage) {
      body = `[Contact: ${content.contactMessage.displayName || 'Shared contact'}]`;
    } else if (content.pollCreationMessage || content.pollCreationMessageV3) {
      const p = content.pollCreationMessage || content.pollCreationMessageV3;
      body = `[Poll: ${p.name || 'Poll'}]`;
    } else if (content.templateMessage) {
      isBusinessTemplate = true;
      const tm = content.templateMessage;
      const hydrated = tm.hydratedTemplate || tm.hydratedFourRowTemplate || tm.fourRowTemplate || {};
      const inter = tm.interactiveMessageTemplate || {};
      const carouselCard = inter.carouselMessage?.cards?.[0];
      const extracted = [
        hydrated.hydratedTitleText || inter.header?.title || carouselCard?.header?.title || '',
        hydrated.hydratedContentText || inter.body?.text || carouselCard?.body?.text || '',
        hydrated.hydratedFooterText || inter.footer?.text || '',
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' — ');
      body = extracted || '[Template message]';
    } else if (content.interactiveMessage) {
      isBusinessTemplate = true;
      const im = content.interactiveMessage;
      const carouselCard = im.carouselMessage?.cards?.[0];
      const extracted = [
        im.header?.title || carouselCard?.header?.title || '',
        im.body?.text || carouselCard?.body?.text || '',
        im.footer?.text || '',
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' — ');
      body = extracted || '[Interactive message]';
    } else if (content.buttonsMessage) {
      isBusinessTemplate = true;
      body = String(content.buttonsMessage.contentText || content.buttonsMessage.text || '[Button message]').trim();
    } else if (content.listMessage) {
      isBusinessTemplate = true;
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
    const timestamp =
      tsSec > 1_000_000_000 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

    let resolvedSenderName = waMsg.pushName || undefined;
    let resolvedSenderPhone;
    const rawParticipant = waMsg.key?.participant || waMsg.participant || '';
    const participantJid = canonicalJid(rawParticipant, waMsg.key?.participantAlt || waMsg.participantAlt);
    if (participantJid && !waMsg.key?.fromMe) {
      const contact = contactsByJid.get(participantJid);
      const best = contact?.name || contact?.verifiedName || contact?.notify || waMsg.pushName;
      const pPhone = jidToPhone(participantJid);
      resolvedSenderPhone = pPhone && pPhone.length >= 10 && pPhone.length <= 13 ? pPhone : undefined;
      resolvedSenderName = best && !isMaskedOrPhoneName(best)
        ? String(best).trim()
        : resolvedSenderPhone
          ? `+${resolvedSenderPhone}`
          : undefined;
    }

    return {
      id: waMsg.key?.id || `${tsSec}-${Math.random().toString(36).slice(2, 8)}`,
      direction: waMsg.key?.fromMe ? 'outbound' : 'inbound',
      body,
      timestamp,
      tsSec: tsSec > 1_000_000_000 ? tsSec : Math.floor(Date.now() / 1000),
      rawKey: waMsg.key ? { remoteJid: waMsg.key.remoteJid, id: waMsg.key.id, fromMe: Boolean(waMsg.key.fromMe) } : undefined,
      senderName: resolvedSenderName,
      senderPhone: resolvedSenderPhone,
      ...(participantJid && !waMsg.key?.fromMe ? { _participantJid: participantJid } : {}),
      isVoiceNote: isVoiceNote || undefined,
      isBusinessTemplate: isBusinessTemplate || undefined,
      mediaType,
      fileName,
    };
  }

  function ensureChatRecord(jid, extra = {}) {
    let rec = chatsByJid.get(jid);
    if (!rec) {
      const isGroup = jid.endsWith('@g.us');
      const rawDigits = isGroup ? '' : jidToPhone(jid);
      const phone = jid.endsWith('@lid')
        ? lidToPnJid.get(jid)
          ? jidToPhone(lidToPnJid.get(jid))
          : ''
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
        archived: Boolean(extra.archived) || archivedJids.has(jid),
        isBusinessTemplate: Boolean(extra.isBusinessTemplate),
        verifiedBusinessName: extra.verifiedBusinessName || '',
        oldestKey: null,
        oldestTsSec: 0,
        messages: new Map(),
      };
      chatsByJid.set(jid, rec);
    } else {
      if (extra.name && isMaskedOrPhoneName(rec.name)) {
        rec.name = resolveChatName(jid, extra.name);
      }
      if (!rec.phone && jid.endsWith('@lid') && lidToPnJid.get(jid)) {
        rec.phone = jidToPhone(lidToPnJid.get(jid));
      }
      if (extra.conversationTimestamp && Number(extra.conversationTimestamp) > rec.conversationTimestamp) {
        rec.conversationTimestamp = Number(extra.conversationTimestamp);
      }
      if (extra.pinned) rec.pinned = true;
      if (extra.isBusinessTemplate) rec.isBusinessTemplate = true;
      if (extra.verifiedBusinessName && !rec.verifiedBusinessName) {
        rec.verifiedBusinessName = extra.verifiedBusinessName;
      }
      if (typeof extra.archived === 'boolean') {
        rec.archived = extra.archived;
        if (extra.archived) archivedJids.add(jid);
        else archivedJids.delete(jid);
      }
    }
    return rec;
  }

  function ingestWhatsAppMessage(waMsg) {
    const rawJid = waMsg?.key?.remoteJid;
    if (!rawJid || isIgnorableJid(rawJid)) return null;
    const jid = canonicalJid(rawJid, waMsg?.key?.remoteJidAlt);
    if (!jid || isIgnorableJid(jid)) return null;

    const info = extractMessageInfo(waMsg);
    if (!info) return null;

    // Keep archived chats silently recorded with archived=true so Qone hides them by default
    // and can still crawl them ONLY when the user explicitly asks about archived chats!
    const isArch = archivedJids.has(jid) || Boolean(chatsByJid.get(jid)?.archived);
    const contactMeta = contactsByJid.get(jid);

    const rec = ensureChatRecord(jid, {
      name: !waMsg.key?.fromMe && !jid.endsWith('@g.us') ? waMsg.pushName : undefined,
      archived: isArch,
      isBusinessTemplate: Boolean(info.isBusinessTemplate),
      verifiedBusinessName: contactMeta?.verifiedName || undefined,
    });

    const tsSec = info.tsSec || Math.floor(Date.parse(info.timestamp) / 1000);
    if (tsSec > rec.conversationTimestamp) {
      rec.conversationTimestamp = tsSec;
    }
    if (info.rawKey && tsSec > 1_000_000_000 && (!rec.oldestTsSec || tsSec < rec.oldestTsSec)) {
      rec.oldestTsSec = tsSec;
      rec.oldestKey = info.rawKey;
    }
    if (info.isBusinessTemplate) {
      rec.isBusinessTemplate = true;
    }
    rec.messages.set(info.id, info);
    return { rec, msg: info, info };
  }

  // Hydrate immediately now that ensureChatRecord is declared
  hydrateFromWorkspaceOnBoot();

  /**
   * Gently backfills deeper WhatsApp history for shallow or recent-only active chats
   * (up to 80 non-archived, non-promo chats with <30 msgs or oldest msg newer than 65 days & <600 msgs)
   * using Baileys fetchMessageHistory, and resolves Business Profiles for raw-phone senders.
   */
  async function backfillShallowChatsInBackground() {
    if (backfillRunning || !sock || !waLoggedIn) return;
    if (typeof sock.fetchMessageHistory !== 'function') return;
    backfillRunning = true;
    let shouldScheduleFollowUp = false;
    try {
      const wsLocal = readWorkspaceLocal();
      const excludedIdSet = new Set(
        (wsLocal?.chats || [])
          .filter((c) => c.isPromotional || c.permission === 'blocked')
          .map((c) => c.id)
      );
      const cutoffMs = Date.now() - 65 * 86400_000;
      const MAX_BACKFILL_PASSES = 5;

      const candidates = [];
      for (const rec of chatsByJid.values()) {
        if (
          isIgnorableJid(rec.jid) ||
          rec.archived ||
          archivedJids.has(rec.jid) ||
          rec.isBusinessTemplate ||
          excludedIdSet.has(rec.id) ||
          historyBackfilledJids.has(rec.jid) ||
          !rec.oldestKey ||
          rec.oldestTsSec <= 1_000_000_000 ||
          rec.messages.size <= 0
        ) {
          continue;
        }
        const needsDepth =
          rec.messages.size < 30 ||
          (rec.oldestTsSec * 1000 > cutoffMs && rec.messages.size < 600);
        if (!needsDepth) {
          historyBackfilledJids.add(rec.jid);
          continue;
        }
        const prev = historyBackfillState.get(rec.jid);
        if (prev) {
          if (
            prev.attempts >= MAX_BACKFILL_PASSES ||
            (rec.oldestTsSec >= prev.oldestTsSec && rec.messages.size <= prev.count)
          ) {
            historyBackfilledJids.add(rec.jid);
            continue;
          }
        }
        candidates.push(rec);
      }

      candidates.sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0));
      const batch = candidates.slice(0, 80);

      let pulledCount = 0;
      for (const rec of batch) {
        if (!sock || !waLoggedIn) break;
        const prev = historyBackfillState.get(rec.jid);
        historyBackfillState.set(rec.jid, {
          oldestTsSec: rec.oldestTsSec,
          count: rec.messages.size,
          attempts: (prev?.attempts || 0) + 1,
        });
        try {
          await sock.fetchMessageHistory(60, rec.oldestKey, rec.oldestTsSec * 1000);
          pulledCount++;
        } catch {
          // non-fatal (some chats have no older messages on phone)
          historyBackfilledJids.add(rec.jid);
        }
        await new Promise((r) => setTimeout(r, 1200));
      }

      if (pulledCount > 0) {
        await new Promise((r) => setTimeout(r, 1800));
        await fetchGroupSubjectsInBackground().catch(() => {});
        scheduleFlushToApp(1500);

        for (const rec of batch) {
          if (historyBackfilledJids.has(rec.jid)) continue;
          const st = historyBackfillState.get(rec.jid);
          if (!st || st.attempts >= MAX_BACKFILL_PASSES) continue;
          const madeProgress = rec.oldestTsSec < st.oldestTsSec || rec.messages.size > st.count;
          const stillNeedsDepth =
            rec.messages.size < 30 ||
            (rec.oldestTsSec * 1000 > cutoffMs && rec.messages.size < 600);
          if (madeProgress && stillNeedsDepth) {
            shouldScheduleFollowUp = true;
            break;
          }
        }
      }

      // Gently inspect official WhatsApp Business profiles on unsaved raw-phone inbound chats
      if (typeof sock.getBusinessProfile === 'function') {
        const unsavedBizCandidates = Array.from(chatsByJid.values())
          .filter(
            (rec) =>
              !rec.isGroup &&
              !rec.verifiedBusinessName &&
              !businessProfileChecked.has(rec.jid) &&
              rec.jid.endsWith('@s.whatsapp.net') &&
              isMaskedOrPhoneName(rec.name)
          )
          .sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0))
          .slice(0, 35);

        let discoveredBiz = 0;
        for (const rec of unsavedBizCandidates) {
          if (!sock || !waLoggedIn) break;
          businessProfileChecked.add(rec.jid);
          try {
            const prof = await sock.getBusinessProfile(rec.jid);
            if (prof && (prof.description || prof.category || prof.email || prof.website?.length)) {
              const bizLabel = String(prof.category || prof.description || 'Verified Business').slice(0, 60);
              rec.verifiedBusinessName = bizLabel;
              discoveredBiz++;
            }
          } catch {
            // not a business account
          }
          await new Promise((r) => setTimeout(r, 450));
        }
        if (discoveredBiz > 0) scheduleFlushToApp(1200);
      }
    } finally {
      backfillRunning = false;
      if (shouldScheduleFollowUp && sock && waLoggedIn) {
        setTimeout(() => {
          backfillShallowChatsInBackground().catch(() => {});
        }, 5000);
      }
    }
  }

  async function fetchChatHistoryOnDemand(phoneOrJid, count = 100, targetDateIso = '', maxPages = 4) {
    await waitForConnection();
    if (typeof sock.fetchMessageHistory !== 'function') {
      return { ok: false, error: 'fetchMessageHistory not supported by Baileys build' };
    }
    let targetJid = '';
    try {
      targetJid = resolveTargetJid(phoneOrJid);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
    let rec = chatsByJid.get(targetJid) || chatsByJid.get(canonicalJid(targetJid));
    if (!rec) {
      const rawStr = String(phoneOrJid || '').trim();
      for (const cand of chatsByJid.values()) {
        if (
          cand.id === rawStr ||
          cand.jid === rawStr ||
          (rawStr && cand.jid === `${rawStr}@g.us`) ||
          (!cand.isGroup && phonesMatch(cand.phone, rawStr))
        ) {
          rec = cand;
          break;
        }
      }
    }
    if (!rec || !rec.oldestKey || !rec.oldestTsSec) {
      return { ok: false, error: 'No message anchor available yet for this chat' };
    }

    const parsedTarget = targetDateIso ? Date.parse(String(targetDateIso)) : 0;
    const targetDateMs = Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : 0;
    const pageLimit = Math.min(5, Math.max(1, Number(maxPages) || 4));
    const batchCount = Math.min(100, Math.max(20, Number(count) || 100));
    let pagesFetched = 0;
    let lastErr = null;

    try {
      for (let page = 0; page < pageLimit; page++) {
        if (!sock || !waLoggedIn || !rec.oldestKey || !rec.oldestTsSec) break;
        const beforeCount = rec.messages.size;
        const beforeOldest = rec.oldestTsSec;
        try {
          await sock.fetchMessageHistory(batchCount, rec.oldestKey, rec.oldestTsSec * 1000);
        } catch (err) {
          lastErr = err;
          break;
        }
        pagesFetched++;
        await new Promise((r) => setTimeout(r, 2200));
        if (targetDateMs > 0 && rec.oldestTsSec * 1000 <= targetDateMs) break;
        if (rec.messages.size === beforeCount && rec.oldestTsSec === beforeOldest) break;
      }

      if (pagesFetched === 0 && lastErr) {
        return { ok: false, error: lastErr?.message || String(lastErr) };
      }

      if (rec.isGroup) {
        await fetchGroupSubjectsInBackground().catch(() => {});
      }
      await flushAllChatsToApp();
      const oldestTimestamp = rec.oldestTsSec ? new Date(rec.oldestTsSec * 1000).toISOString() : null;
      log(`On-demand history for ${rec.jid}: pages=${pagesFetched}, msgs=${rec.messages.size}, oldest=${oldestTimestamp || 'n/a'}`);
      return {
        ok: true,
        jid: rec.jid,
        messagesCount: rec.messages.size,
        oldestTimestamp,
        pagesFetched,
      };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function scheduleFlushToApp(delayMs = 1500) {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushAllChatsToApp().catch((err) => log(`Flush error: ${err?.message || err}`));
    }, delayMs);
  }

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
      fs.writeFileSync(path.join(avatarsDir, fname), buf);
      return `${mediaUrlPrefix}/avatars/${fname}`;
    } catch {
      return null;
    }
  }

  async function fetchProfilePicturesInBackground(jids) {
    if (!sock || !waLoggedIn) return;
    let updated = 0;
    for (const jid of jids.slice(0, 120)) {
      if (!sock || !waLoggedIn) break;
      if (isIgnorableJid(jid)) continue;
      const rec = chatsByJid.get(jid);
      if (!rec || (rec.avatarUrl && rec.avatarUrl.startsWith(mediaUrlPrefix))) continue;
      const localUrl = await fetchAndCacheAvatarLocally(jid, rec.id);
      if (localUrl) {
        rec.avatarUrl = localUrl;
        updated++;
      }
    }
    if (updated > 0) scheduleFlushToApp(1000);
  }

  async function fetchGroupSubjectsInBackground() {
    if (!sock || !waLoggedIn) return;
    try {
      const groups = await sock.groupFetchAllParticipating();
      const wsLocal = readWorkspaceLocal();
      const savedNameByLast10 = new Map();
      for (const c of wsLocal?.contacts || []) {
        const p = normalizePhone(c?.phone || '');
        if (p.length >= 10 && c?.name && !isMaskedOrPhoneName(c.name)) {
          savedNameByLast10.set(p.slice(-10), String(c.name).trim());
        }
      }
      for (const ch of wsLocal?.chats || []) {
        if (!ch?.isGroup && ch?.phone && ch?.name && !isMaskedOrPhoneName(ch.name)) {
          const p = normalizePhone(ch.phone);
          if (p.length >= 10 && !savedNameByLast10.has(p.slice(-10))) {
            savedNameByLast10.set(p.slice(-10), String(ch.name).trim());
          }
        }
      }

      let count = 0;
      for (const [gid, meta] of Object.entries(groups || {})) {
        if (meta?.subject) {
          groupNamesByJid.set(gid, meta.subject);
          const rec = chatsByJid.get(gid);
          if (rec) rec.name = meta.subject;
          count++;
        }
        if (Array.isArray(meta?.participants) && meta.participants.length > 0) {
          const formattedMembers = [];
          for (const p of meta.participants) {
            // Learn @lid <-> @s.whatsapp.net mappings directly from WhatsApp group metadata!
            const rawId = String(p?.id || '');
            const rawLid = String(p?.lid || (rawId.endsWith('@lid') ? rawId : ''));
            const rawPn = String(p?.phoneNumber || p?.jid || (rawId.endsWith('@s.whatsapp.net') ? rawId : ''));
            if (rawLid && rawPn) {
              const pnClean = rawPn.includes('@') ? rawPn : `${normalizePhone(rawPn)}@s.whatsapp.net`;
              if (pnClean.endsWith('@s.whatsapp.net')) {
                lidToPnJid.set(rawLid, pnClean);
              }
            }

            const resolvedPid = canonicalJid(rawPn || rawId, rawLid);
            if (isSelfJid(resolvedPid) || isSelfJid(rawId)) {
              formattedMembers.push('You');
              continue;
            }
            const ph = jidToPhone(resolvedPid);
            const c = contactsByJid.get(resolvedPid) || contactsByJid.get(rawId) || contactsByJid.get(rawLid);
            const savedByPhone = ph.length >= 10 ? savedNameByLast10.get(ph.slice(-10)) : undefined;
            const nm =
              (savedByPhone && !isMaskedOrPhoneName(savedByPhone) ? savedByPhone : '') ||
              (c?.name && !isMaskedOrPhoneName(c.name) ? c.name.trim() : '') ||
              (c?.verifiedName && !isMaskedOrPhoneName(c.verifiedName) ? c.verifiedName.trim() : '') ||
              (c?.notify && !isMaskedOrPhoneName(c.notify) ? c.notify.trim() : '');
            if (nm && ph.length >= 10) {
              formattedMembers.push(`${nm} (+${ph})`);
            } else if (nm) {
              formattedMembers.push(nm);
            } else if (ph.length >= 10) {
              formattedMembers.push(`+${ph}`);
            }
          }
          if (formattedMembers.length > 0) {
            groupParticipantsByJid.set(gid, Array.from(new Set(formattedMembers)));
          }
        }
      }

      // Retroactively upgrade any group messages whose sender was an unresolved @lid or raw +91 phone!
      for (const rec of chatsByJid.values()) {
        if (!rec.isGroup) continue;
        for (const m of rec.messages.values()) {
          if (m.direction === 'outbound') continue;
          const pJid = m._participantJid ? canonicalJid(m._participantJid) : '';
          if (pJid && !m.senderPhone) {
            const pPhone = jidToPhone(pJid);
            if (pPhone && pPhone.length >= 10 && pPhone.length <= 13) {
              m.senderPhone = pPhone;
            }
          }
          if (m.senderPhone && (!m.senderName || isMaskedOrPhoneName(m.senderName))) {
            const saved = savedNameByLast10.get(m.senderPhone.slice(-10));
            const c = pJid ? contactsByJid.get(pJid) : contactsByJid.get(`${m.senderPhone}@s.whatsapp.net`);
            const best =
              saved ||
              (c?.name && !isMaskedOrPhoneName(c.name) ? c.name.trim() : '') ||
              (c?.verifiedName && !isMaskedOrPhoneName(c.verifiedName) ? c.verifiedName.trim() : '') ||
              (c?.notify && !isMaskedOrPhoneName(c.notify) ? c.notify.trim() : '');
            m.senderName = best || `+${m.senderPhone}`;
          }
        }
      }

      if (count > 0) scheduleFlushToApp(1000);
    } catch {
      // non-fatal
    }
  }

  async function flushAllChatsToApp() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const ws = readWorkspaceLocal();
    const blockedSet = new Set(
      (ws?.chats || []).filter((c) => c.permission === 'blocked').map((c) => c.id)
    );

    const sorted = Array.from(chatsByJid.values())
      .filter((rec) => {
        if (isIgnorableJid(rec.jid)) return false;
        if (blockedSet.has(rec.id)) return false;
        if (rec.messages.size === 0 && !rec.conversationTimestamp) return false;
        return true;
      })
      .sort((a, b) => {
        const aArch = a.archived || archivedJids.has(a.jid) ? 1 : 0;
        const bArch = b.archived || archivedJids.has(b.jid) ? 1 : 0;
        if (aArch !== bArch) return aArch - bArch;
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
      const msgs = Array.from(rec.messages.values())
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
        .map((m) => ({
          id: m.id,
          direction: m.direction,
          body: m.body,
          timestamp: m.timestamp,
          ...(m.senderName ? { senderName: m.senderName } : {}),
          ...(m.senderPhone ? { senderPhone: m.senderPhone } : {}),
          ...(m.isVoiceNote ? { isVoiceNote: true } : {}),
          ...(m.isBusinessTemplate ? { isBusinessTemplate: true } : {}),
          ...(m.mediaType ? { mediaType: m.mediaType } : {}),
          ...(m.fileName ? { fileName: m.fileName } : {}),
        }));
      const latest = msgs[msgs.length - 1];
      const contactMeta = contactsByJid.get(rec.jid);
      const hasTemplateMsg = Boolean(rec.isBusinessTemplate) || msgs.some((m) => m.isBusinessTemplate);
      const verifiedBusinessName = rec.verifiedBusinessName || contactMeta?.verifiedName || undefined;
      const fallbackTs = rec.conversationTimestamp
        ? new Date(rec.conversationTimestamp * 1000).toISOString()
        : '1970-01-01T00:00:00.000Z';
      return {
        id: rec.id,
        name: resolveChatName(rec.jid, rec.name),
        phone: rec.phone,
        isGroup: rec.isGroup,
        archived: Boolean(rec.archived || archivedJids.has(rec.jid)),
        ...(hasTemplateMsg ? { isBusinessTemplate: true } : {}),
        ...(verifiedBusinessName ? { verifiedBusinessName } : {}),
        avatarUrl: rec.avatarUrl || undefined,
        participants: rec.isGroup ? groupParticipantsByJid.get(rec.jid) || undefined : undefined,
        inboxOrder: idx,
        lastMessage: latest?.body || '',
        lastDirection: latest?.direction || 'inbound',
        lastTimestamp: latest?.timestamp || fallbackTs,
        fullHistory: msgs.length >= 20,
        messages: msgs.slice(-2500),
      };
    });

  const contactsMap = new Map();
    const contactsPriority = new Map(); // 2 = address book name, 1 = verifiedName, 0 = pushName notify
    for (const [jid, c] of contactsByJid.entries()) {
      if (jid.endsWith('@g.us')) continue;
      const resolved = canonicalJid(jid);
      const phone = resolved.endsWith('@s.whatsapp.net')
        ? jidToPhone(resolved)
        : normalizePhone(c?.phoneNumber || '');
      if (phone.length < 10 || phone.length > 13) continue;

      let bestName = '';
      let priority = -1;
      if (c?.name && !isMaskedOrPhoneName(c.name)) {
        bestName = c.name.trim();
        priority = 2;
      } else if (c?.verifiedName && !isMaskedOrPhoneName(c.verifiedName)) {
        bestName = c.verifiedName.trim();
        priority = 1;
      } else if (c?.notify && !isMaskedOrPhoneName(c.notify)) {
        bestName = c.notify.trim();
        priority = 0;
      }
      if (!bestName) continue;
      const prevPri = contactsPriority.get(phone) ?? -1;
      if (priority >= prevPri) {
        contactsMap.set(phone, { phone, name: bestName, isAddressBook: priority >= 1 });
        contactsPriority.set(phone, priority);
      }
    }
    const payloadContacts = Array.from(contactsMap.values());

    if (payloadChats.length === 0 && payloadContacts.length === 0) {
      return { ok: true, syncedCount: 0 };
    }

    const res = await fetchJson(
      `${appBaseUrl}/api/wa-bridge/sync`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-qone-user-id': userId,
          'x-qone-internal-secret': INTERNAL_WORKER_SECRET,
        },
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
    log(`Flushed ${payloadChats.length} chats, ${payloadContacts.length} contacts (${totalMsgs} msgs) ok=${res.ok}`);
    return { ok: res.ok, syncedCount: payloadChats.length, totalMessages: totalMsgs, result: res.data };
  }

  function resolveTargetJid(phoneOrJid) {
    const raw = String(phoneOrJid || '').trim();
    if (raw.includes('@')) return raw;
    if (raw.startsWith('group-')) return `${raw.slice(6)}@g.us`;
    if (raw.startsWith('lid-')) return canonicalJid(`${raw.slice(4)}@lid`);
    let cleanPhone = normalizePhone(raw);
    if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
    if (!cleanPhone) throw new Error('Valid phone number or group ID is required');
    return `${cleanPhone}@s.whatsapp.net`;
  }

  async function waitForConnection() {
    if ((!sock || !waLoggedIn) && waState === 'booting') {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline && (!sock || !waLoggedIn)) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!sock || !waLoggedIn) throw new Error('WhatsApp is not connected yet');
  }

  async function sendDirectMessage(phone, message, opts = {}) {
    await waitForConnection();
    let text = String(message || '').trim();
    if (!text) throw new Error('Message text is required');
    const jid = resolveTargetJid(phone);

    const mentionEntries = Array.isArray(opts?.mentionPhones)
      ? opts.mentionPhones
          .map((p) => {
            const d = normalizePhone(p);
            const norm = d.length === 10 ? `91${d}` : d;
            return norm.length >= 10 ? { digits: norm, jid: `${norm}@s.whatsapp.net` } : null;
          })
          .filter(Boolean)
      : [];
    const mentionJids = mentionEntries.map((m) => m.jid);

    // Ensure WhatsApp renders REAL clickable blue @mentions in group chats by including @<digits> in text!
    if (mentionEntries.length > 0) {
      const wsLocal = readWorkspaceLocal();
      for (const m of mentionEntries) {
        if (text.includes(`@${m.digits}`)) continue;
        const contactRec = (wsLocal?.contacts || []).find(
          (c) => normalizePhone(c?.phone || '').slice(-10) === m.digits.slice(-10)
        );
        const contactName = (contactRec?.name || '').trim();
        let replaced = false;
        if (contactName) {
          const escFull = contactName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const firstTok = contactName.split(/\s+/)[0];
          const escFirst = firstTok ? firstTok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
          const fullRe = new RegExp(`@${escFull}\\b`, 'i');
          if (fullRe.test(text)) {
            text = text.replace(fullRe, `@${m.digits}`);
            replaced = true;
          } else if (escFirst && escFirst.length >= 2) {
            const firstRe = new RegExp(`@${escFirst}\\b`, 'i');
            if (firstRe.test(text)) {
              text = text.replace(firstRe, `@${m.digits}`);
              replaced = true;
            }
          }
        }
        if (!replaced) {
          text = `@${m.digits} ${text}`;
        }
      }
    }

    const payload = {
      text,
      ...(mentionJids.length > 0 ? { mentions: mentionJids } : {}),
    };

    let sendOpts;
    if (opts?.quotedMessageId) {
      let qParticipant = opts.quotedParticipant ? resolveTargetJid(opts.quotedParticipant) : undefined;
      if (!qParticipant && jid.endsWith('@g.us')) {
        const grpRec = chatsByJid.get(jid);
        const origMsg = grpRec?.messages?.get(String(opts.quotedMessageId));
        if (origMsg?.senderPhone) {
          qParticipant = resolveTargetJid(origMsg.senderPhone);
        }
      }
      sendOpts = {
        quoted: {
          key: {
            remoteJid: jid,
            id: String(opts.quotedMessageId),
            fromMe: Boolean(opts.quotedFromMe),
            ...(qParticipant ? { participant: qParticipant } : {}),
          },
          message: {
            conversation: String(opts.quotedText || ''),
          },
        },
      };
    }

    await sock.sendMessage(jid, payload, sendOpts);
    lastActivityAt = new Date().toISOString();
    log(`Sent WhatsApp message to ${jid} (${text.length} chars, mentions=${mentionJids.length}, quoted=${Boolean(sendOpts)}).`);
    return { ok: true, target: jid, sentAt: lastActivityAt };
  }

  async function postWhatsAppStatus({ text, backgroundColor = '#0F172A', font = 1 }) {
    await waitForConnection();
    const body = String(text || '').trim();
    if (!body) throw new Error('Status text is required');
    const statusJids = Array.from(contactsByJid.keys())
      .filter((j) => j.endsWith('@s.whatsapp.net') && !isSelfJid(j))
      .slice(0, 250);
    if (sock?.user?.id) {
      statusJids.unshift(`${jidToPhone(sock.user.id)}@s.whatsapp.net`);
    }
    await sock.sendMessage(
      'status@broadcast',
      { text: body },
      {
        backgroundColor: String(backgroundColor || '#0F172A'),
        font: Number(font) || 1,
        statusJidList: Array.from(new Set(statusJids)),
      }
    );
    lastActivityAt = new Date().toISOString();
    log(`Posted WhatsApp Status (${body.length} chars to ${statusJids.length} contacts).`);
    return { ok: true, recipientsCount: statusJids.length, sentAt: lastActivityAt };
  }

  async function createWhatsAppGroup({ subject, participantPhones }) {
    await waitForConnection();
    const title = String(subject || '').trim();
    if (!title) throw new Error('Group subject is required');
    const jids = (Array.isArray(participantPhones) ? participantPhones : [])
      .map((p) => {
        const d = normalizePhone(p);
        const norm = d.length === 10 ? `91${d}` : d;
        return norm.length >= 10 ? `${norm}@s.whatsapp.net` : '';
      })
      .filter(Boolean);
    if (jids.length === 0) throw new Error('At least one valid participant phone number is required');
    const created = await sock.groupCreate(title, jids);
    const groupId = created?.id ? `group-${String(created.id).split('@')[0]}` : '';
    if (created?.id) groupNamesByJid.set(created.id, title);
    lastActivityAt = new Date().toISOString();
    log(`Created WhatsApp group "${title}" (${groupId}) with ${jids.length} participants.`);
    return { ok: true, groupId, jid: created?.id, subject: title, participantCount: jids.length };
  }

  async function manageGroupParticipants({ groupId, participantPhones, action }) {
    await waitForConnection();
    const jid = resolveTargetJid(groupId);
    if (!jid.endsWith('@g.us')) throw new Error('Valid WhatsApp group ID is required');
    const validActions = new Set(['add', 'remove', 'promote', 'demote']);
    if (!validActions.has(action)) throw new Error(`Unsupported group action: ${action}`);
    const jids = (Array.isArray(participantPhones) ? participantPhones : [])
      .map((p) => {
        const d = normalizePhone(p);
        const norm = d.length === 10 ? `91${d}` : d;
        return norm.length >= 10 ? `${norm}@s.whatsapp.net` : '';
      })
      .filter(Boolean);
    if (jids.length === 0) throw new Error('At least one valid participant phone number is required');
    const res = await sock.groupParticipantsUpdate(jid, jids, action);
    lastActivityAt = new Date().toISOString();
    log(`Group "${jid}" participants ${action} (${jids.length} users).`);
    return { ok: true, target: jid, action, results: res };
  }

  async function sendDocumentMessage(phone, { base64, fileName, mimetype, caption }) {
    await waitForConnection();
    if (!base64) throw new Error('Document base64 content is required');
    const jid = resolveTargetJid(phone);
    const buffer = Buffer.from(base64, 'base64');
    await sock.sendMessage(jid, {
      document: buffer,
      fileName: fileName || 'Qone-Document.pdf',
      mimetype: mimetype || 'application/pdf',
      caption: caption || '',
    });
    lastActivityAt = new Date().toISOString();
    log(`Sent WhatsApp document "${fileName}" to ${jid} (${buffer.length} bytes).`);
    return { ok: true, target: jid, fileName, sentAt: lastActivityAt };
  }

  async function sendPollMessage(phone, { name, values, selectableCount = 1 }) {
    await waitForConnection();
    const jid = resolveTargetJid(phone);
    const cleanValues = (Array.isArray(values) ? values : []).map((v) => String(v).trim()).filter(Boolean).slice(0, 12);
    if (!name || cleanValues.length < 2) throw new Error('Poll requires a question and at least 2 options');
    await sock.sendMessage(jid, {
      poll: {
        name: String(name).trim(),
        values: cleanValues,
        selectableCount: Math.max(1, Number(selectableCount) || 1),
      },
    });
    lastActivityAt = new Date().toISOString();
    log(`Sent WhatsApp poll "${name}" to ${jid}.`);
    return { ok: true, target: jid, name, options: cleanValues };
  }

  async function sendLocationMessage(phone, { latitude, longitude, name, address }) {
    await waitForConnection();
    const jid = resolveTargetJid(phone);
    await sock.sendMessage(jid, {
      location: {
        degreesLatitude: Number(latitude),
        degreesLongitude: Number(longitude),
        name: name || '',
        address: address || '',
      },
    });
    lastActivityAt = new Date().toISOString();
    log(`Sent WhatsApp location pin to ${jid}.`);
    return { ok: true, target: jid };
  }

  async function performChatAction(phoneOrJid, action) {
    await waitForConnection();
    const jid = resolveTargetJid(phoneOrJid);
    if (action === 'pin') await sock.chatModify({ pin: true }, jid);
    else if (action === 'unpin') await sock.chatModify({ pin: false }, jid);
    else if (action === 'mute') await sock.chatModify({ mute: 8 * 60 * 60 * 1000 }, jid);
    else if (action === 'unmute') await sock.chatModify({ mute: null }, jid);
    else if (action === 'archive') await sock.chatModify({ archive: true, lastMessages: [] }, jid);
    else if (action === 'unarchive') await sock.chatModify({ archive: false, lastMessages: [] }, jid);
    else if (action === 'mark_read') await sock.chatModify({ markRead: true, lastMessages: [] }, jid);
    else if (action === 'mark_unread') await sock.chatModify({ markRead: false, lastMessages: [] }, jid);
    else throw new Error(`Unsupported chat action: ${action}`);
    lastActivityAt = new Date().toISOString();
    log(`Chat action "${action}" applied on ${jid}.`);
    return { ok: true, target: jid, action };
  }

  async function sendEventMessage(target, { name, description, startIso, locationName }) {
    const ok = await waitForConnection(10000);
    if (!ok || !sock) throw new Error('WhatsApp is not connected yet');
    const jid = resolveTargetJid(target);
    if (!jid) throw new Error('Invalid target phone or group ID');
    const startMs = startIso && !Number.isNaN(Date.parse(startIso)) ? Date.parse(startIso) : Date.now() + 3600_000;
    try {
      await sock.sendMessage(jid, {
        event: {
          name: String(name || 'Meeting'),
          description: String(description || 'Scheduled via Qone'),
          startDate: new Date(startMs),
          location: locationName ? { name: String(locationName) } : undefined,
        },
      });
      return { ok: true, target: jid, nativeEvent: true };
    } catch {
      // Fallback formatted RSVP invite card if Baileys version rejects native event proto
      const whenIst = new Date(startMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      const fallbackText = `📅 *Event Invite: ${name || 'Meeting'}*\n• *When:* ${whenIst} IST${locationName ? `\n• *Where:* ${locationName}` : ''}${description ? `\n• *Details:* ${description}` : ''}`;
      await sock.sendMessage(jid, { text: fallbackText });
      return { ok: true, target: jid, nativeEvent: false };
    }
  }

  async function sendBatchMessages(targets, message) {
    await waitForConnection();
    const results = [];
    for (const t of (Array.isArray(targets) ? targets : []).slice(0, 30)) {
      try {
        const phone = typeof t === 'string' ? t : t.phone;
        const r = await sendDirectMessage(phone, message);
        results.push({ phone, ok: true, target: r.target });
        await new Promise((res) => setTimeout(res, 1200));
      } catch (err) {
        results.push({ phone: typeof t === 'string' ? t : t.phone, ok: false, error: err?.message || String(err) });
      }
    }
    return { ok: true, sentCount: results.filter((r) => r.ok).length, total: results.length, results };
  }

  async function connect() {
    if (resetting || connecting) return;
    connecting = true;
    try {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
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
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const { version } = await fetchLatestBaileysVersion().catch(() => ({
        version: [2, 3000, 1015901307],
      }));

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
        if (sock !== currentSock) return;
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          sawQrThisCycle = true;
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
          log('QR code generated and ready to scan.');
        }

        if (connection === 'open') {
          const wasFreshQrScan = sawQrThisCycle;
          sawQrThisCycle = false;
          waLoggedIn = true;
          waState = 'logged_in';
          currentQrString = null;
          currentQrPng = null;
          lastError = null;
          lastDisconnectCode = null;
          consecutiveCloseCount = 0;
          lastActivityAt = new Date().toISOString();
          log(`Connected natively as ${currentSock?.user?.id || 'linked device'}!`);

          if (wasFreshQrScan) {
            const linkedDigits = String(currentSock?.user?.id || '').split(':')[0].replace(/[^\d]/g, '');
            fetchJson(`${appBaseUrl}/api/wa-bridge/welcome`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-qone-user-id': userId,
                'x-qone-internal-secret': INTERNAL_WORKER_SECRET,
              },
              body: JSON.stringify({ phone: linkedDigits }),
            }).catch(() => {});
          }

          fetchGroupSubjectsInBackground().catch(() => {});
          setTimeout(() => {
            const topJids = Array.from(chatsByJid.values())
              .sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0))
              .map((c) => c.jid);
            fetchProfilePicturesInBackground(topJids).catch(() => {});
          }, 3000);
          setTimeout(() => {
            backfillShallowChatsInBackground().catch(() => {});
          }, 9000);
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
          log(`Closed (code=${statusCode}, consecutive=${consecutiveCloseCount}) reconnect=${shouldReconnect}`);

          if (isLoggedOut) {
            fs.rmSync(authDir, { recursive: true, force: true });
            fs.mkdirSync(authDir, { recursive: true });
            if (!resetting) setTimeout(() => connect(), 2000);
          } else if (shouldReconnect) {
            const delayMs = isReplaced
              ? Math.min(30000, 8000 * consecutiveCloseCount)
              : Math.min(15000, 3000 * Math.min(consecutiveCloseCount, 5));
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              stats.watchdogRecoveries++;
              connect();
            }, delayMs);
          }
        }
      });

      currentSock.ev.on('lid-mapping.update', (mapping) => {
        try {
          const items = Array.isArray(mapping) ? mapping : [mapping];
          for (const item of items) {
            if (item?.lid && item?.pn) {
              const lid = String(item.lid).includes('@') ? String(item.lid) : `${item.lid}@lid`;
              const pn = String(item.pn).includes('@')
                ? String(item.pn)
                : `${normalizePhone(item.pn)}@s.whatsapp.net`;
              registerContactMapping({ id: lid, phoneNumber: normalizePhone(pn) });
            }
          }
          saveContactsCache();
        } catch {
          // non-fatal
        }
      });

      currentSock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
        syncProgress.syncing = true;
        syncProgress.startedAt = syncProgress.startedAt || new Date().toISOString();

        for (const c of contacts || []) registerContactMapping(c);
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
          const isArch = Boolean(ch.archived);
          if (isArch) archivedJids.add(resolvedId);
          ensureChatRecord(resolvedId, {
            name: ch.name || '',
            conversationTimestamp: Number(ch.conversationTimestamp || 0),
            pinned: Boolean(ch.pinned),
            archived: isArch,
          });
        }

        for (const m of messages || []) ingestWhatsAppMessage(m);
        scheduleFlushToApp(1200);

        const topJids = Array.from(chatsByJid.values())
          .sort((a, b) => (b.conversationTimestamp || 0) - (a.conversationTimestamp || 0))
          .map((c) => c.jid);
        fetchProfilePicturesInBackground(topJids).catch(() => {});
        setTimeout(() => {
          backfillShallowChatsInBackground().catch(() => {});
        }, 6000);
      });

      const handleContactsEvent = (contacts) => {
        for (const c of contacts || []) registerContactMapping(c);
        for (const rec of chatsByJid.values()) {
          const refreshed = resolveChatName(rec.jid, rec.name);
          if (refreshed && !isMaskedOrPhoneName(refreshed)) rec.name = refreshed;
        }
        saveContactsCache();
        scheduleFlushToApp(1500);
      };
      currentSock.ev.on('contacts.upsert', handleContactsEvent);
      currentSock.ev.on('contacts.update', handleContactsEvent);

      currentSock.ev.on('chats.upsert', (chats) => {
        for (const ch of chats || []) {
          if (!ch?.id || isIgnorableJid(ch.id)) continue;
          const resolvedId = canonicalJid(ch.id, ch.pnJid || '');
          const isArch = Boolean(ch.archived);
          if (isArch) archivedJids.add(resolvedId);
          ensureChatRecord(resolvedId, {
            name: ch.name || '',
            conversationTimestamp: Number(ch.conversationTimestamp || 0),
            pinned: Boolean(ch.pinned),
            archived: isArch,
          });
        }
        scheduleFlushToApp(2000);
      });

      currentSock.ev.on('chats.update', (updates) => {
        let changed = false;
        for (const ch of updates || []) {
          if (!ch?.id || isIgnorableJid(ch.id)) continue;
          if (typeof ch.archived === 'boolean') {
            const resolvedId = canonicalJid(ch.id);
            if (ch.archived) archivedJids.add(resolvedId);
            else archivedJids.delete(resolvedId);
            const rec = chatsByJid.get(resolvedId);
            if (rec) {
              rec.archived = ch.archived;
            }
            fetchJson(`${appBaseUrl}/api/wa-bridge/sync`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-qone-user-id': userId,
                'x-qone-internal-secret': INTERNAL_WORKER_SECRET,
              },
              body: JSON.stringify({
                chats: [{ id: chatIdFromJid(resolvedId), archived: ch.archived }],
              }),
            }).catch(() => {});
            changed = true;
          }
        }
        if (changed) scheduleFlushToApp(1200);
      });

      // React 📎 on ANY message in ANY chat -> automatically save to Personal Wiki!
      currentSock.ev.on('messages.reaction', async (reactions) => {
        for (const item of reactions || []) {
          try {
            const emoji = String(item?.reaction?.text || '').trim();
            if (emoji !== '📎') continue;
            const rawJid = item?.key?.remoteJid;
            const targetMsgId = item?.key?.id;
            if (!rawJid || !targetMsgId) continue;
            const jid = canonicalJid(rawJid);
            const chat = chatsByJid.get(jid);
            const origMsg = chat?.messages?.get(targetMsgId);
            if (!origMsg?.body) continue;
            await fetchJson(`${appBaseUrl}/api/wa-bridge/reaction`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-qone-user-id': userId,
                'x-qone-internal-secret': INTERNAL_WORKER_SECRET,
              },
              body: JSON.stringify({
                emoji,
                chatId: chat.id,
                chatName: resolveChatName(jid, chat.name),
                messageBody: origMsg.body,
                senderName: origMsg.direction === 'outbound' ? 'You' : origMsg.senderName || chat.name,
                timestamp: origMsg.timestamp,
              }),
            });
          } catch {
            // non-fatal
          }
        }
      });

      currentSock.ev.on('messages.upsert', async ({ messages, type }) => {
        for (const waMsg of messages || []) {
          const res = ingestWhatsAppMessage(waMsg);
          if (!res) continue;

          // In-chat `/qone <instruction>` or `/ignore` command from owner in ANY DM or group!
          if (
            waMsg?.key?.fromMe &&
            (type === 'notify' || type === 'append') &&
            (/^\/qone\s+/i.test(res.info.body) || /^\/ignore$/i.test(res.info.body.trim()))
          ) {
            const rawJid = waMsg.key.remoteJid;
            const jid = canonicalJid(rawJid, waMsg.key.remoteJidAlt);
            const chatName = resolveChatName(jid, res.rec?.name || '');
            const isBareIgnore = /^\/ignore$/i.test(res.info.body.trim());
            const promptText = isBareIgnore
              ? `/ignore ${chatName}`
              : `[Context: Chat with ${chatName}] ${res.info.body.replace(/^\/qone\s+/i, '').trim()}`;
            if (promptText && sock && waLoggedIn) {
              fetchJson(`${appBaseUrl}/api/agent`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-qone-user-id': userId,
                  'x-qone-internal-secret': INTERNAL_WORKER_SECRET,
                },
                body: JSON.stringify({
                  message: promptText,
                  source: 'self_chat',
                }),
              })
                .then(async (agentRes) => {
                  const reply = agentRes.data?.reply;
                  if (reply && sock && waLoggedIn && !isBareIgnore) {
                    await sock.sendMessage(rawJid, { text: `⚡ Qone: ${reply}` });
                  }
                })
                .catch(() => {});
            }
          }
        }
        scheduleFlushToApp(800);
      });
    } catch (err) {
      lastError = err?.message || String(err);
      waState = 'error';
      log(`Connect error: ${lastError}`);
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
          sock.ev.removeAllListeners();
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
      archivedJids.clear();
      historyBackfilledJids.clear();
      historyBackfillState.clear();
      businessProfileChecked.clear();
      try {
        if (fs.existsSync(contactsCachePath)) fs.unlinkSync(contactsCachePath);
      } catch {
        // ignore
      }
      fs.rmSync(authDir, { recursive: true, force: true });
      fs.mkdirSync(authDir, { recursive: true });
    } finally {
      resetting = false;
    }
    await connect();
    return { ok: true, userId, waLoggedIn, waState };
  }

  function getStatus() {
    return {
      ok: true,
      running: true,
      userId,
      engine: 'baileys-multi-tenant-websocket',
      waLoggedIn,
      waState,
      phone: sock?.user?.id ? jidToPhone(sock.user.id) : '',
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      lastSyncAt,
      lastActivityAt,
      qrCapturedAt,
      lastError,
      lastDisconnectCode,
      stats,
      syncProgress,
    };
  }

  function getQrPng() {
    return currentQrPng;
  }

  return {
    userId,
    connect,
    resetSession,
    flushAllChatsToApp,
    fetchChatHistoryOnDemand,
    sendDirectMessage,
    postWhatsAppStatus,
    createWhatsAppGroup,
    manageGroupParticipants,
    sendDocumentMessage,
    sendPollMessage,
    sendLocationMessage,
    sendEventMessage,
    performChatAction,
    sendBatchMessages,
    getStatus,
    getQrPng,
  };
}
