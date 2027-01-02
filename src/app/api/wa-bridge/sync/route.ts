import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { ApprovalDraft, ClawChat, TriageBucket } from '@/lib/types';
import {
  formatPerisclawDraftCard,
  isMetaCloudConfigured,
  sendMetaCloudProactive,
} from '@/lib/meta-cloud-wa';
import { dispatchWhatsAppSend } from '@/lib/agent-brain';
import { appendGoogleSheetRow, searchGoogleDriveFiles } from '@/lib/google-workspace';
import { buildOwnerWritingVoice } from '@/lib/writing-voice';
import {
  isBusinessLeadAlertChat,
  isPromotionalChat,
  isPromotionalOrAutomatedMessage,
  isTransactionalServiceChat,
} from '@/lib/promo-filter';
import { redactSecrets } from '@/lib/secret-guard';

export const dynamic = 'force-dynamic';

async function deliverProactiveToOwner(
  ownerPhone: string,
  text: string,
  userId: string
): Promise<{ ok: boolean; messageId?: string; via?: 'meta' | 'baileys' }> {
  if (!ownerPhone) return { ok: false };
  if (isMetaCloudConfigured()) {
    const metaRes = await sendMetaCloudProactive(ownerPhone, text).catch(() => ({
      ok: false,
      messageId: undefined,
    }));
    if (metaRes.ok) return { ok: true, messageId: metaRes.messageId, via: 'meta' };
  }
  const bRes = await dispatchWhatsAppSend(ownerPhone, text, userId).catch(() => ({ ok: false }));
  if (bRes.ok) return { ok: true, via: 'baileys' };
  return { ok: false };
}

interface IncomingChatMessage {
  id?: string;
  direction?: 'inbound' | 'outbound';
  body?: string;
  timestamp?: string;
  senderName?: string;
  senderPhone?: string;
  senderAvatarUrl?: string;
  isVoiceNote?: boolean;
  isBusinessTemplate?: boolean;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  fileName?: string;
}

interface IncomingChatPayload {
  id?: string;
  name?: string;
  phone?: string;
  isGroup?: boolean;
  archived?: boolean;
  isBusinessTemplate?: boolean;
  verifiedBusinessName?: string;
  avatarUrl?: string;
  participants?: string[];
  lastMessage?: string;
  lastDirection?: 'inbound' | 'outbound';
  lastTimestamp?: string;
  inboxOrder?: number;
  fullHistory?: boolean;
  messages?: IncomingChatMessage[];
}

const WAITING_CUE_REGEX =
  /\?|please|confirm|let me know|revert|update|share|send|tomorrow|today|eod|check|call|meeting|proposal|quote|invoice|sign|waiting|pending|follow\s?up|will get back|by\s+\d/i;

function classifyTriage(
  lastDirection: 'inbound' | 'outbound',
  lastMessage: string
): { triage: TriageBucket; commitmentNote?: string } {
  const cleanMsg = (lastMessage || '').trim();

  if (lastDirection === 'inbound') {
    return {
      triage: 'needs_you',
      commitmentNote: cleanMsg ? 'Inbound message awaiting your reply' : 'Unanswered inbound message',
    };
  }

  if (lastDirection === 'outbound' && WAITING_CUE_REGEX.test(cleanMsg)) {
    return {
      triage: 'waiting',
      commitmentNote: cleanMsg.includes('?')
        ? 'Waiting on their answer to your question'
        : 'Waiting on follow-up / commitment confirmation',
    };
  }

  return {
    triage: 'later',
  };
}

function normalizeChatId(chat: IncomingChatPayload): string {
  if (chat.id && chat.id.trim()) return chat.id.trim();
  const digits = String(chat.phone || '').replace(/[^\d]/g, '');
  if (digits.length >= 10) return digits;
  const slug = String(chat.name || 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `chat-${slug || 'unknown'}`;
}

function isMaskedOrPhoneName(name?: string): boolean {
  const n = (name || '').trim();
  if (!n) return true;
  if (/^\+?[\d\s\-()∙•·*]+$/.test(n)) return true;
  return false;
}

export async function POST(req: NextRequest) {
  let payload: { chats?: IncomingChatPayload[]; contacts?: { name?: string; phone?: string }[] } = {};
  try {
    payload = (await req.json()) as {
      chats?: IncomingChatPayload[];
      contacts?: { name?: string; phone?: string }[];
    };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const userId = getRequestUserId(req);
  const incoming = Array.isArray(payload.chats) ? payload.chats : [];
  const incomingContacts = Array.isArray(payload.contacts) ? payload.contacts : [];
  const workspace = getWorkspace(userId);

  // Merge full WhatsApp saved address-book contacts while preserving existing emails!
  const contactByPhone = new Map<string, { name: string; email?: string }>();
  for (const c of workspace.contacts || []) {
    const p = String(c.phone || '').replace(/[^\d]/g, '');
    if (p.length >= 10 && p.length <= 13 && c.name && !isMaskedOrPhoneName(c.name)) {
      contactByPhone.set(p, { name: c.name.trim(), ...(c.email ? { email: c.email } : {}) });
    }
  }
  for (const c of incomingContacts as Array<{ phone?: string; name?: string; isAddressBook?: boolean }>) {
    const p = String(c.phone || '').replace(/[^\d]/g, '');
    if (p.length >= 10 && p.length <= 13 && c.name && !isMaskedOrPhoneName(c.name)) {
      const existingContact = contactByPhone.get(p);
      if (!existingContact || c.isAddressBook === true) {
        contactByPhone.set(p, {
          name: c.name.trim(),
          ...(existingContact?.email ? { email: existingContact.email } : {}),
        });
      }
    }
  }
  if (contactByPhone.size > 0) {
    workspace.contacts = Array.from(contactByPhone.entries()).map(([phone, entry]) => ({
      phone,
      name: entry.name,
      ...(entry.email ? { email: entry.email } : {}),
    }));
  }

  // Build last-10 phone -> real saved name map (from address book + 1:1 DMs) to resolve WhatsApp group senders cleanly!
  const savedNameByLast10 = new Map<string, string>();
  for (const [phone, entry] of contactByPhone.entries()) {
    if (phone.length >= 10 && entry.name && !isMaskedOrPhoneName(entry.name)) {
      savedNameByLast10.set(phone.slice(-10), entry.name);
    }
  }
  for (const chat of workspace.chats) {
    if (!chat.isGroup && chat.phone && chat.name && !isMaskedOrPhoneName(chat.name)) {
      const d = chat.phone.replace(/[^\d]/g, '');
      if (d.length >= 10 && !savedNameByLast10.has(d.slice(-10))) {
        savedNameByLast10.set(d.slice(-10), chat.name.trim());
      }
    }
  }
  const resolveGroupSenderLabel = (rawSenderName?: string, rawSenderPhone?: string): string | undefined => {
    const cleanPhone = String(rawSenderPhone || '').replace(/[^\d]/g, '');
    if (rawSenderName && !isMaskedOrPhoneName(rawSenderName)) return rawSenderName.trim();
    if (cleanPhone.length >= 10) {
      const saved = savedNameByLast10.get(cleanPhone.slice(-10));
      if (saved) return saved;
      return `+${cleanPhone}`;
    }
    return rawSenderName?.trim() || undefined;
  };

  const existingById = new Map<string, ClawChat>();
  for (const chat of workspace.chats) {
    // Drop stale 14-15 digit WhatsApp @lid duplicate chats automatically
    if (/^\d{14,}$/.test(chat.id)) continue;
    existingById.set(chat.id, chat);
  }

  let syncedCount = 0;
  let skippedBlocked = 0;
  let skippedGroups = 0;

  for (const raw of incoming) {
    const isGroup = Boolean(raw.isGroup);
    const id = normalizeChatId(raw);
    if (/^\d{14,}$/.test(id)) continue;
    const existing = existingById.get(id);

    // Respect per-chat Privacy Firewall: never read or ingest blocked chats
    if (existing?.permission === 'blocked') {
      skippedBlocked++;
      continue;
    }

    // Archived chats are stored silently with archived=true so Qone IGNORES them everywhere by default,
    // yet can still crawl them ONLY when the user explicitly asks to check archived chats!
    const isArchived = typeof raw.archived === 'boolean' ? raw.archived : Boolean(existing?.archived);
    if (isArchived && (!raw.messages || raw.messages.length === 0) && !raw.lastMessage && existing) {
      existing.archived = true;
      existing.triage = 'later';
      skippedBlocked++;
      continue;
    }

    const phone = String(raw.phone || existing?.phone || '').replace(/[^\d]/g, '');
    const savedContactName = phone ? contactByPhone.get(phone)?.name : undefined;
    const rawName = String(raw.name || '').trim();
    const existingName = String(existing?.name || '').trim();
    const name =
      (savedContactName && !isMaskedOrPhoneName(savedContactName) ? savedContactName : '') ||
      (existingName && !isMaskedOrPhoneName(existingName) ? existingName : '') ||
      (rawName && !isMaskedOrPhoneName(rawName) ? rawName : '') ||
      existingName ||
      rawName ||
      id;
    const hasFullMessages = Array.isArray(raw.messages) && raw.messages.length > 0;

    // Always union existingNonSync + incoming raw.messages by msgId so older messages are NEVER wiped on restart!
    const existingNonSync = (existing?.messages || []).filter((m) => !String(m.id || '').startsWith('sync-'));
    const baseExisting = hasFullMessages ? existingNonSync : [...(existing?.messages || [])];

    const mergedById = new Map<string, (typeof baseExisting)[number]>();
    for (const m of baseExisting) {
      const upgradedName =
        isGroup && m.direction === 'inbound'
          ? resolveGroupSenderLabel(m.senderName, m.senderPhone)
          : m.senderName;
      mergedById.set(m.id, upgradedName && upgradedName !== m.senderName ? { ...m, senderName: upgradedName } : m);
    }

    let lastDirection: 'inbound' | 'outbound' =
      raw.lastDirection === 'outbound' ? 'outbound' : existing?.lastDirection || 'inbound';
    let lastMessage = String(raw.lastMessage ?? existing?.lastMessage ?? '').trim();
    let lastTimestamp = raw.lastTimestamp || existing?.lastTimestamp || new Date().toISOString();

    if (hasFullMessages && raw.messages) {
      for (const m of raw.messages) {
        const body = String(m.body || '').trim();
        if (!body) continue;
        const dir: 'inbound' | 'outbound' = m.direction === 'outbound' ? 'outbound' : 'inbound';
        const msgId = m.id || `${m.timestamp || lastTimestamp}-${dir}-${body.slice(0, 24)}`;
        const prev = mergedById.get(msgId);
        const mergedSenderPhone = m.senderPhone || prev?.senderPhone;
        const mergedSenderName =
          dir === 'inbound'
            ? resolveGroupSenderLabel(m.senderName || prev?.senderName, mergedSenderPhone)
            : m.senderName || prev?.senderName;
        mergedById.set(msgId, {
          id: msgId,
          direction: dir,
          body,
          timestamp: m.timestamp || lastTimestamp,
          ...(mergedSenderName ? { senderName: mergedSenderName } : {}),
          ...(mergedSenderPhone ? { senderPhone: mergedSenderPhone } : {}),
          ...(m.senderAvatarUrl ? { senderAvatarUrl: m.senderAvatarUrl } : {}),
          ...(m.isVoiceNote ? { isVoiceNote: true } : {}),
          ...(m.isBusinessTemplate ? { isBusinessTemplate: true } : {}),
          ...(m.mediaUrl ? { mediaUrl: m.mediaUrl } : {}),
          ...(m.mediaType ? { mediaType: m.mediaType } : {}),
          ...(m.fileName ? { fileName: m.fileName } : {}),
        });
      }
    } else if (lastMessage && baseExisting.length === 0) {
      const syntheticId = `sync-${id}-${lastDirection}-${lastMessage.slice(0, 24)}`;
      mergedById.set(syntheticId, {
        id: syntheticId,
        direction: lastDirection,
        body: lastMessage,
        timestamp: lastTimestamp,
      });
    }

    const mergedMessages = Array.from(mergedById.values()).sort((a, b) => {
      const ta = Date.parse(a.timestamp || '') || 0;
      const tb = Date.parse(b.timestamp || '') || 0;
      return ta - tb;
    });
    if (mergedMessages.length > 0 && hasFullMessages) {
      const latestMsg = mergedMessages[mergedMessages.length - 1];
      lastMessage = latestMsg.body || lastMessage;
      lastDirection = latestMsg.direction;
      if (latestMsg.timestamp) {
        lastTimestamp = latestMsg.timestamp;
      }
    }

    const hasOwnerReplied = mergedMessages.some((m) => m.direction === 'outbound');
    const ownerPhoneDigits = (workspace.settings.ownerPhone || '').replace(/[^\d]/g, '');
    const isBusinessTemplate =
      Boolean(raw.isBusinessTemplate) ||
      Boolean(existing?.isBusinessTemplate) ||
      mergedMessages.some((m) => m.isBusinessTemplate);
    const verifiedBusinessName = raw.verifiedBusinessName || existing?.verifiedBusinessName || undefined;

    const isPromo =
      isPromotionalOrAutomatedMessage({
        chatName: name,
        verifiedBusinessName,
        phone,
        body: lastMessage,
        isGroup,
        isBusinessTemplate,
        ownerPhone: ownerPhoneDigits,
        hasOwnerReplied,
      }) ||
      (existing?.isPromotional === true && !hasOwnerReplied);

    const classified = classifyTriage(lastDirection, lastMessage);
    const triage: TriageBucket = isArchived || isPromo ? 'later' : classified.triage;
    const commitmentNote = isArchived || isPromo ? undefined : classified.commitmentNote;

    const updatedChat: ClawChat = {
      id,
      name,
      phone,
      isGroup,
      archived: isArchived,
      isPromotional: isPromo,
      ...(isBusinessTemplate ? { isBusinessTemplate: true } : {}),
      ...(verifiedBusinessName ? { verifiedBusinessName } : {}),
      permission: existing?.permission || 'read_write',
      triage,
      commitmentNote: commitmentNote || (isArchived || isPromo ? undefined : existing?.commitmentNote),
      lastMessage,
      lastDirection,
      lastTimestamp,
      ...(raw.avatarUrl || existing?.avatarUrl
        ? { avatarUrl: raw.avatarUrl || existing?.avatarUrl }
        : {}),
      ...(Array.isArray(raw.participants) && raw.participants.length > 0
        ? { participants: raw.participants }
        : existing?.participants
          ? { participants: existing.participants }
          : {}),
      ...(typeof raw.inboxOrder === 'number'
        ? { inboxOrder: raw.inboxOrder }
        : typeof existing?.inboxOrder === 'number'
          ? { inboxOrder: existing.inboxOrder }
          : {}),
      messages: mergedMessages.slice(-2500),
    };

    existingById.set(id, updatedChat);

    // Detect brand-new inbound message (newer than existing lastTimestamp) for Auto-Wake Missions & Watch-and-Act Rules!
    const prevLastTs = existing?.lastTimestamp ? Date.parse(existing.lastTimestamp) : 0;
    const newLastTs = lastTimestamp ? Date.parse(lastTimestamp) : 0;
    const isFreshInbound =
      !isArchived &&
      lastDirection === 'inbound' &&
      Boolean(lastMessage) &&
      newLastTs > prevLastTs &&
      Date.now() - newLastTs < 10 * 60 * 1000;

    if (isFreshInbound && !isPromo) {
      const ownerPhone = (workspace.settings.ownerPhone || '').replace(/[^\d]/g, '');

      // 1. Auto-Wake Active Missions the instant the target contact replies!
      for (const mission of workspace.missions || []) {
        if (mission.status !== 'active' && mission.status !== 'waiting_reply') continue;
        const mPhone = (mission.targetPhone || '').replace(/[^\d]/g, '');
        const phoneMatch = mPhone.length >= 10 && phone.endsWith(mPhone.slice(-10));
        const nameMatch = mission.targetName && name.toLowerCase().includes(mission.targetName.toLowerCase());
        if (phoneMatch || nameMatch) {
          mission.status = 'waiting_reply';
          mission.lastActionAt = new Date().toISOString();
          mission.log = mission.log || [];
          mission.log.push({
            time: new Date().toISOString(),
            note: `Auto-woke on reply from ${name}: "${lastMessage.slice(0, 120)}"`,
          });
          if (ownerPhone) {
            await deliverProactiveToOwner(
              ownerPhone,
              `⚡ *Mission Update — ${mission.title}*\n*${name}* just replied:\n> ${lastMessage.slice(0, 260)}\n\nReply to tell me how to respond or say *"mark mission done"*.`,
              userId
            ).catch(() => {});
          }
        }
      }

      // 2. Evaluate Watch-and-Act Event Rules
      const lowerMsg = lastMessage.toLowerCase();
      const lowerName = name.toLowerCase();
      for (const rule of workspace.watchRules || []) {
        if (!rule.active) continue;
        const val = (rule.matchValue || '').toLowerCase();
        const matched =
          rule.triggerType === 'any_inbound' ||
          (rule.triggerType === 'keyword' && val && lowerMsg.includes(val)) ||
          (rule.triggerType === 'sender' && val && lowerName.includes(val)) ||
          (rule.triggerType === 'media_document' &&
            (lowerMsg.includes('[document:') || lowerMsg.includes('.pdf') || (val && lowerMsg.includes(val))));
        if (!matched) continue;

        rule.triggerCount = (rule.triggerCount || 0) + 1;
        rule.lastTriggeredAt = new Date().toISOString();

        if (rule.actionType === 'save_to_wiki') {
          workspace.wiki.unshift({
            id: `wiki-rule-${Date.now()}`,
            title: `[Rule: ${rule.name}] ${name}`,
            category: 'Note',
            content: `[${name}] ${lastMessage}`,
            tags: ['watch-rule', rule.name.toLowerCase().slice(0, 20)],
            createdAt: new Date().toISOString(),
          });
        } else if (rule.actionType === 'log_to_sheet' && rule.actionConfig?.sheetName) {
          const found = await searchGoogleDriveFiles(
            workspace,
            rule.actionConfig.sheetName,
            'application/vnd.google-apps.spreadsheet',
            1,
            false,
            userId
          ).catch(() => ({ ok: false, files: [] }));
          const sheet = found.files?.[0];
          if (sheet) {
            await appendGoogleSheetRow(
              workspace,
              sheet.id,
              [
                new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
                name,
                phone || id,
                lastMessage.slice(0, 300),
                rule.name,
              ],
              'A1',
              userId
            ).catch(() => {});
          }
        } else if (rule.actionType === 'auto_draft' && !isGroup && phone.length >= 10) {
          const draftBody =
            (rule.actionConfig?.replyHint || '').trim() ||
            `Hi ${name}, thanks for your message! I've noted this and will get back to you shortly.`;
          const ruleDraft: ApprovalDraft = {
            id: `watchdraft-${Date.now()}`,
            channel: 'whatsapp',
            targetPhone: phone.length === 10 ? `91${phone}` : phone,
            targetName: name,
            message: draftBody,
            reason: `Watch rule auto-draft (${rule.name}): "${lastMessage.slice(0, 90)}"`,
            source: 'automation',
            status: 'pending',
            createdAt: new Date().toISOString(),
          };
          const sentRuleDraft = await deliverProactiveToOwner(
            ownerPhone,
            `👁️ *Watch Rule Auto-Draft (${rule.name})*\n_From ${name}:_ "${lastMessage.slice(0, 140)}"\n\n${formatPerisclawDraftCard(ruleDraft)}`,
            userId
          ).catch(() => ({ ok: false, messageId: undefined }));
          if (sentRuleDraft.ok) {
            ruleDraft.metaMessageId = sentRuleDraft.messageId;
            ruleDraft.notifiedAt = new Date().toISOString();
          }
          workspace.approvals.unshift(ruleDraft);
          continue;
        }

        if (ownerPhone) {
          await deliverProactiveToOwner(
            ownerPhone,
            `👁️ *Watch Rule Triggered: ${rule.name}*\n• From: *${name}*\n• Message: "${lastMessage.slice(0, 220)}"\n• Action: ${rule.actionType.replace('_', ' ')}`,
            userId
          ).catch(() => {});
        }
      }

      // 2b. Focus Shield Autopilot (VIP/Emergency breakthrough OR polite 1-time auto-ack + hold for catch-up)
      const fsState = workspace.focusShield;
      const focusShieldActive = Boolean(
        fsState?.active && !Number.isNaN(Date.parse(fsState.endsAt || '')) && Date.parse(fsState.endsAt) > Date.now()
      );
      let handledByFocusShieldNonVip = false;
      const isHumanNonServiceDm =
        !isGroup &&
        phone.length >= 10 &&
        !phone.endsWith('9187951540') &&
        !(ownerPhone.length >= 10 && phone.endsWith(ownerPhone.slice(-10))) &&
        !isBusinessLeadAlertChat(name, phone, lastMessage) &&
        !isTransactionalServiceChat(updatedChat) &&
        !isPromotionalChat(updatedChat, ownerPhone);

      if (focusShieldActive && fsState && isHumanNonServiceDm) {
        if (!Array.isArray(fsState.heldMessages)) fsState.heldMessages = [];
        if (!Array.isArray(fsState.ackedChatIds)) fsState.ackedChatIds = [];
        if (!Array.isArray(fsState.vipPhones)) fsState.vipPhones = [];

        const senderLast10 = phone.slice(-10);
        const isVipPhone = fsState.vipPhones.some((vp) => {
          const d = String(vp || '').replace(/\D/g, '');
          return d.length >= 10 && d.slice(-10) === senderLast10;
        });
        const isEmergencyMsg =
          /\b(urgent|emergency|hospital|asap|call\s+now|stuck|payment\s+failed)\b/i.test(lastMessage);
        const isVipBreakthrough = isVipPhone || isEmergencyMsg;

        const alreadyHeldSameMsg = fsState.heldMessages.some(
          (h) => h.chatId === id && h.timestamp === lastTimestamp
        );
        if (!alreadyHeldSameMsg) {
          fsState.heldMessages.push({
            chatId: id,
            chatName: name,
            phone,
            body: redactSecrets(lastMessage).slice(0, 260),
            timestamp: lastTimestamp,
            isVip: isVipBreakthrough,
          });
          if (fsState.heldMessages.length > 60) {
            fsState.heldMessages = fsState.heldMessages.slice(-60);
          }
        }

        if (isVipBreakthrough) {
          if (ownerPhone && !alreadyHeldSameMsg) {
            await deliverProactiveToOwner(
              ownerPhone,
              `🚨 *Focus Shield VIP Breakthrough (${fsState.label})*\n*${name}* (+${phone}) sent an ${
                isVipPhone ? 'VIP' : 'urgent'
              } message:\n> ${redactSecrets(lastMessage).slice(0, 260)}`,
              userId
            ).catch(() => {});
          }
        } else {
          handledByFocusShieldNonVip = true;
          if (
            updatedChat.permission === 'read_write' &&
            !fsState.ackedChatIds.includes(id) &&
            workspace.settings.globalSendPolicy !== 'never' &&
            fsState.autoAckMessage?.trim()
          ) {
            const ackRes = await dispatchWhatsAppSend(
              updatedChat.phone,
              fsState.autoAckMessage,
              userId
            ).catch(() => ({ ok: false }));
            if (ackRes.ok) {
              fsState.ackedChatIds.push(id);
            }
          }
        }
      }

      // 3. Proactive Smart Reply Suggestions (Perisclaw's #1 hook: auto-drafts in owner's writing voice for real 1-to-1 inbound questions!)
      const proactiveEnabled = workspace.settings.proactiveDraftSuggestions !== false;
      const trimmedLastMessage = lastMessage.trim();
      const isUrlOnly = /^https?:\/\/\S+$/i.test(trimmedLastMessage);
      const isAwsConsoleOrSsoLink =
        /(?:https?:\/\/)?[^\s]*(?:amazonaws\.com|awsapps\.com|console\.aws\.|signin\.aws\.|aws\.amazon\.com\/console|\/sso\b|\bsso\.|okta\.com|auth0\.com|login\.microsoftonline\.com)/i.test(
          trimmedLastMessage
        );
      const isBotOrSpam =
        isGroup ||
        !phone ||
        phone.length < 10 ||
        phone.endsWith('9187951540') ||
        isUrlOnly ||
        isAwsConsoleOrSsoLink ||
        isBusinessLeadAlertChat(name, phone, lastMessage) ||
        isTransactionalServiceChat(updatedChat) ||
        isPromotionalChat(updatedChat, ownerPhone) ||
        (ownerPhone.length >= 10 && phone.endsWith(ownerPhone.slice(-10))) ||
        /\b(otp|verification\s+code|do\s+not\s+share|credited|debited|a\/c|unsubscribe|promo|offer|zomato|swiggy|razorpay|bank|rbi)\b/i.test(
          `${name} ${lastMessage}`
        );
      const looksReplyWorthy =
        lastMessage.length >= 8 &&
        (/\?/.test(lastMessage) ||
          /\b(please|pls|plz|can\s+you|could\s+you|send|share|call|meet|meeting|schedule|confirm|update|when|where|price|quote|proposal|link|today|tomorrow|urgent|sir|bro)\b/i.test(
            lastMessage
          ));
      const dedupeKey = `${id}:${newLastTs}`;
      if (!Array.isArray(workspace.proactiveSuggestedChatKeys)) {
        workspace.proactiveSuggestedChatKeys = [];
      }
      const alreadySuggested = workspace.proactiveSuggestedChatKeys.includes(dedupeKey);
      const openaiKey = (process.env.OPENAI_API_KEY || workspace.settings.openaiApiKey || '').trim();

      if (
        proactiveEnabled &&
        !handledByFocusShieldNonVip &&
        !isBotOrSpam &&
        looksReplyWorthy &&
        !alreadySuggested &&
        ownerPhone &&
        openaiKey
      ) {
        workspace.proactiveSuggestedChatKeys.push(dedupeKey);
        if (workspace.proactiveSuggestedChatKeys.length > 100) {
          workspace.proactiveSuggestedChatKeys = workspace.proactiveSuggestedChatKeys.slice(-100);
        }
        try {
          const voice = buildOwnerWritingVoice(workspace);
          const recentCtx = mergedMessages
            .slice(-6)
            .map((m) => `${m.direction === 'outbound' ? 'You' : name}: ${redactSecrets(m.body)}`)
            .join('\n');
          const aiRes = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              temperature: 0.3,
              max_tokens: 140,
              messages: [
                {
                  role: 'system',
                  content: `You are ${workspace.settings.ownerName}'s WhatsApp executive assistant. Draft ONE short, natural, ready-to-send reply to the latest incoming message. Match the owner's writing voice:\n${voice}\nReturn ONLY the reply text (no quotes, no explanation).`,
                },
                { role: 'user', content: `Contact: ${name}\nRecent chat:\n${recentCtx}` },
              ],
            }),
          });
          if (aiRes.ok) {
            const aiData = (await aiRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
            const suggestedReply = (aiData.choices?.[0]?.message?.content || '').trim().replace(/^["']|["']$/g, '');
            if (suggestedReply && suggestedReply.length >= 2) {
              const draft: ApprovalDraft = {
                id: `auto-${Date.now()}`,
                channel: 'whatsapp',
                targetPhone: phone.length === 10 ? `91${phone}` : phone,
                targetName: name,
                message: suggestedReply,
                reason: `Proactive suggestion for inbound: "${lastMessage.slice(0, 90)}"`,
                source: 'automation',
                status: 'pending',
                createdAt: new Date().toISOString(),
              };
              const cardText = `💡 *Suggested Reply for ${name}*\n_They wrote:_ "${lastMessage.slice(0, 140)}"\n\n${formatPerisclawDraftCard(draft)}`;
              const sent = await deliverProactiveToOwner(ownerPhone, cardText, userId).catch(() => ({
                ok: false,
                messageId: undefined,
              }));
              if (sent.ok) {
                draft.metaMessageId = sent.messageId;
                draft.notifiedAt = new Date().toISOString();
                workspace.approvals.unshift(draft);
              }
            }
          }
        } catch {
          // non-fatal
        }
      }
    }

    // If a resolved phone-numbered 1-to-1 chat arrives with the exact same name as an older `lid-*` chat,
    // remove the duplicate `lid-*` entry so each person appears once cleanly.
    if (!isGroup && phone.length >= 7 && !id.startsWith('lid-') && name.length >= 2) {
      const nameLower = name.toLowerCase();
      for (const [otherId, otherChat] of existingById.entries()) {
        if (otherId.startsWith('lid-') && !otherChat.isGroup && otherChat.name.toLowerCase() === nameLower) {
          existingById.delete(otherId);
        }
      }
    }

    syncedCount++;
  }

  // Backfill real saved contact names & promotional flags across ALL existing chats
  const ownerDigitsFinal = (workspace.settings.ownerPhone || '').replace(/[^\d]/g, '');
  for (const chat of existingById.values()) {
    if (!chat.isGroup && chat.phone) {
      const saved = contactByPhone.get(chat.phone.replace(/[^\d]/g, ''))?.name;
      if (saved && !isMaskedOrPhoneName(saved) && (isMaskedOrPhoneName(chat.name) || saved.toLowerCase() !== chat.name.toLowerCase())) {
        if (isMaskedOrPhoneName(chat.name)) chat.name = saved;
      }
    }
    if (chat.archived) {
      chat.triage = 'later';
    }
    if (isBusinessLeadAlertChat(chat.name, chat.phone, chat.lastMessage)) {
      chat.isPromotional = false;
      chat.triage = 'later';
    } else if (isPromotionalChat(chat, ownerDigitsFinal)) {
      chat.isPromotional = true;
      chat.triage = 'later';
    } else if (chat.isPromotional) {
      chat.isPromotional = false;
    }
  }

  const allValidChats = Array.from(existingById.values()).filter(
    (c) => (c.messages && c.messages.length > 0) || Boolean((c.lastMessage || '').trim())
  );
  const sortChats = (a: ClawChat, b: ClawChat) => {
    const aSelf = a.name.toLowerCase().includes('(you)') ? 1 : 0;
    const bSelf = b.name.toLowerCase().includes('(you)') ? 1 : 0;
    if (aSelf !== bSelf) return bSelf - aSelf;
    return Date.parse(b.lastTimestamp || '0') - Date.parse(a.lastTimestamp || '0');
  };
  const activeChats = allValidChats.filter((c) => !c.archived).sort(sortChats).slice(0, 1200);
  const archivedChats = allValidChats.filter((c) => Boolean(c.archived)).sort(sortChats).slice(0, 300);
  workspace.chats = [...activeChats, ...archivedChats];

  saveWorkspace(workspace, userId);

  const counts = {
    needs_you: workspace.chats.filter(
      (c) => c.permission !== 'blocked' && !c.archived && !c.isPromotional && c.triage === 'needs_you'
    ).length,
    waiting: workspace.chats.filter(
      (c) => c.permission !== 'blocked' && !c.archived && !c.isPromotional && c.triage === 'waiting'
    ).length,
    later: workspace.chats.filter(
      (c) => c.permission !== 'blocked' && !c.archived && c.triage === 'later'
    ).length,
  };

  return NextResponse.json({
    ok: true,
    syncedCount,
    skippedBlocked,
    skippedGroups,
    totalChats: workspace.chats.length,
    counts,
  });
}
