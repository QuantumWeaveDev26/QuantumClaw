import fs from 'fs';
import {
  ApprovalDraft,
  ClawChat,
  ClawMission,
  ClawReminder,
  ClawWorkspace,
  WatchRule,
  WikiEntry,
} from './types';
import { buildOwnerWritingVoice } from './writing-voice';
import { isPromotionalChat } from './promo-filter';
import {
  appendGoogleSheetRow,
  buildGoogleConnectUrl,
  createCalendarEvent,
  createGoogleContact,
  createGoogleDoc,
  createGoogleDriveFolder,
  createGoogleSheet,
  deleteCalendarEvent,
  fetchRecentGoogleMeetTranscripts,
  getGmailMessageDetail,
  listCalendarEvents,
  listFilesInGoogleDriveFolder,
  listGmailMessages,
  listGoogleContacts,
  readGoogleSheetRows,
  resolveDriveMimeType,
  searchGoogleDriveFiles,
  sendGmailMessage,
  shareGoogleDriveFile,
  updateCalendarEvent,
} from './google-workspace';
import { uploadAndSendMetaCloudMedia } from './meta-cloud-wa';
import { generateBrandedPdfBuffer, renderTableToPngBuffer, saveGeneratedPdf } from './asset-generator';
import {
  buildProposalPdfFromContext,
  delegateCommitmentsToTeam,
  formatPostMeetingActionCard,
  ingestMeetingContext,
} from './meeting-context';

const WORKER_BASE = (process.env.WA_WORKER_URL || 'http://127.0.0.1:3011').replace(/\/+$/, '');
const WORKER_SEND_URL = `${WORKER_BASE}/send-direct`;

async function callWorkerEndpoint(
  endpoint: string,
  payload: Record<string, unknown>,
  timeoutMs = 15000
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${WORKER_BASE}/${endpoint.replace(/^\/+/, '')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || data.ok === false) {
      return { ok: false, error: String(data.error || `Worker HTTP ${res.status}`) };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Worker unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

function recordUsageTurn(state: ClawWorkspace, feature: string) {
  const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (!state.usage) {
    state.usage = { dateIst: todayIst, turnsToday: 0, dailyLimit: 500, byFeature: {}, last7Days: [] };
  }
  if (state.usage.dateIst !== todayIst) {
    state.usage.last7Days = [
      ...(state.usage.last7Days || []),
      { dateIst: state.usage.dateIst, turns: state.usage.turnsToday },
    ].slice(-7);
    state.usage.dateIst = todayIst;
    state.usage.turnsToday = 0;
  }
  state.usage.turnsToday++;
  state.usage.byFeature[feature] = (state.usage.byFeature[feature] || 0) + 1;
}

const DEFAULT_N8N_ROUTER_URL = 'https://n8n.srv1871828.hstgr.cloud/webhook/qone-router';
const QONE_BOT_PHONES = new Set([
  '9187951540',
  '919187951540',
  (process.env.META_WA_BOT_PHONE || '').replace(/\D/g, ''),
].filter(Boolean));

function isQoneSelfBotOrOwner(state: ClawWorkspace, phone: string): boolean {
  const digits = normalizeDigits(phone);
  if (!digits) return false;
  const last10 = digits.slice(-10);
  for (const bot of QONE_BOT_PHONES) {
    if (bot.slice(-10) === last10) return true;
  }
  const ownerDigits = normalizeDigits(state.settings.ownerPhone || '');
  if (ownerDigits.length >= 10 && ownerDigits.slice(-10) === last10) return true;
  return false;
}

function buildConversationHistoryBlock(state: ClawWorkspace): string {
  const recent = (state.agentHistory || []).slice(-10);
  if (recent.length === 0) return '';
  return recent
    .map((m) => `${m.role === 'user' ? 'User' : 'Qone'}: ${m.text.replace(/\s+/g, ' ').slice(0, 320)}`)
    .join('\n');
}

interface N8nRouterResponse {
  ok?: boolean;
  agent?: 'history_briefing' | 'draft_message' | 'general_assistant';
  action?: 'draft_whatsapp' | 'draft_email' | 'schedule_reminder' | 'schedule_whatsapp' | 'clarify';
  targetName?: string;
  targetPhone?: string;
  targetEmail?: string;
  subject?: string;
  message?: string;
  dueAtIso?: string;
  dueLabelIst?: string;
  repeatMinutes?: number;
  reply?: string;
}

function isReadOnlyInfoQuery(prompt: string): boolean {
  const p = prompt.trim();
  const hasExplicitActionVerb =
    /\b(send|text|whatsapp|message\s+(?:to\s+)?[a-z]|draft|reply\s+to|remind\s+me|schedule\s+(?:a\s+)?(?:message|whatsapp|meeting|call)|book\s+(?:a\s+)?meeting|email\s+[a-z]|ask\s+(?:him|her|them)|tell\s+(?:him|her|them)|change\s+(?:it|the\s+draft)|edit\s+(?:it|the\s+draft)|make\s+it\b)\b/i.test(
      p
    );
  if (hasExplicitActionVerb) return false;
  return (
    /^(?:how\s+many|what|who|when|where|which|did\b|do\s+i|have\s+i|any\b|show|list|check|give\s+me|tell\s+me\s+(?:about|how|what|who)|brief|summarize|summary|count|leads?\b|today'?s?\b|yesterday'?s?\b)/i.test(
      p
    ) || /\?$/.test(p)
  );
}

interface ParsedLeadPing {
  name: string;
  phone: string;
  campaign: string;
  timestamp: string;
  hourIst: number;
  timeLabelIst: string;
}

function buildLeadsReport(state: ClawWorkspace, rawPrompt: string): string {
  const lower = rawPrompt.toLowerCase();
  const wantsYesterday = /\byesterday\b/.test(lower);
  const wantsWeek = /\b(this\s+week|last\s+7\s+days|weekly|past\s+week)\b/.test(lower);

  const now = new Date();
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const yesterdayStr = new Date(now.getTime() - 86400_000).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  const weekCutoffMs = now.getTime() - 7 * 86400_000;

  const targetDateLabel = wantsWeek
    ? 'this week (last 7 days)'
    : wantsYesterday
      ? new Date(now.getTime() - 86400_000).toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        })
      : now.toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        });

  const pings: ParsedLeadPing[] = [];

  for (const chat of state.chats) {
    if (chat.permission === 'blocked' || chat.archived) continue;
    for (const m of chat.messages || []) {
      const body = m.body || '';
      const isLeadPing =
        /new\s+lead\s+arrived/i.test(body) ||
        (/campaign\s*:/i.test(body) && /landed\s*:/i.test(body));
      if (!isLeadPing) continue;

      const d = new Date(m.timestamp);
      if (Number.isNaN(d.getTime())) continue;
      const msgDay = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const inRange = wantsWeek
        ? d.getTime() >= weekCutoffMs
        : wantsYesterday
          ? msgDay === yesterdayStr
          : msgDay === todayStr;
      if (!inRange) continue;

      // Parse Lead Name (👤 *Name* or Name: ...)
      const nameMatch =
        body.match(/👤\s*\*?([^\n*]+)\*?/) ||
        body.match(/(?:lead|name)\s*[:\-]\s*\*?([^\n*]+)\*?/i);
      const phoneMatch =
        body.match(/📱\s*([+\d\s\-]{8,18})/) ||
        body.match(/(?:\+?91[\s\-]?)?[6-9]\d{9}/);
      const campaignMatch =
        body.match(/campaign\s*:\s*\*?([^\n*]+)\*?/i) ||
        body.match(/source\s*:\s*\*?([^\n*]+)\*?/i);

      const rawPhone = (phoneMatch?.[1] || phoneMatch?.[0] || '').trim();
      const normPhone = rawPhone.replace(/\D/g, '');
      const phoneKey = normPhone.length >= 10 ? normPhone.slice(-10) : normPhone;
      const name = (nameMatch?.[1] || rawPhone || 'Unknown lead').trim();
      const campaign = (campaignMatch?.[1] || 'General').trim();

      const hourIst = Number(
        d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })
      );
      const timeLabelIst = d
        .toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        })
        .toLowerCase();

      pings.push({
        name,
        phone: phoneKey ? `+91 ${phoneKey.slice(0, 5)} ${phoneKey.slice(5)}` : rawPhone,
        campaign,
        timestamp: m.timestamp,
        hourIst: Number.isNaN(hourIst) ? 12 : hourIst,
        timeLabelIst,
      });
    }
  }

  pings.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  if (pings.length === 0) {
    return [
      `*0 leads* ${wantsWeek ? 'this week' : wantsYesterday ? `yesterday (${targetDateLabel})` : `today, ${targetDateLabel}`}.`,
      '',
      'No new lead pings have arrived in your synced WhatsApp chats for this period yet. Want me to check yesterday or the full week instead?',
    ].join('\n');
  }

  // Deduplicate by normalized phone (or lowercased name if phone missing)
  const uniqueMap = new Map<string, ParsedLeadPing & { count: number; aliases: string[]; campaigns: Set<string> }>();
  const repeatNotes: string[] = [];

  for (const p of pings) {
    const key = p.phone.replace(/\D/g, '').slice(-10) || p.name.toLowerCase();
    const existing = uniqueMap.get(key);
    if (!existing) {
      uniqueMap.set(key, {
        ...p,
        count: 1,
        aliases: [p.name],
        campaigns: new Set([p.campaign]),
      });
    } else {
      existing.count++;
      existing.campaigns.add(p.campaign);
      if (!existing.aliases.some((a) => a.toLowerCase() === p.name.toLowerCase())) {
        existing.aliases.push(p.name);
      }
      // Prefer a real name over raw phone string
      if (/^\+?[\d\s\-]+$/.test(existing.name) && !/^\+?[\d\s\-]+$/.test(p.name)) {
        existing.name = p.name;
      }
    }
  }

  const uniqueLeads = Array.from(uniqueMap.values());
  const repeatCount = pings.length - uniqueLeads.length;
  for (const u of uniqueLeads) {
    if (u.count > 1) {
      const aliasText = u.aliases.length > 1 ? `${u.aliases.join(' / ')}` : u.name;
      repeatNotes.push(`${aliasText} (${u.count}x)`);
    }
  }

  // Campaign split across unique leads
  const campaignCounts = new Map<string, number>();
  for (const u of uniqueLeads) {
    for (const c of u.campaigns) {
      campaignCounts.set(c, (campaignCounts.get(c) || 0) + 1);
    }
  }
  const campaignSplit = Array.from(campaignCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([camp, cnt]) => `${cnt} from ${camp}`)
    .join(', ');

  const latestTime = pings[0].timeLabelIst;
  const periodPhrase = wantsWeek
    ? `*${uniqueLeads.length} unique lead${uniqueLeads.length === 1 ? '' : 's'} this week*`
    : wantsYesterday
      ? `*${uniqueLeads.length} lead${uniqueLeads.length === 1 ? '' : 's'} yesterday*, ${targetDateLabel}`
      : `*${uniqueLeads.length} lead${uniqueLeads.length === 1 ? '' : 's'} today*, ${targetDateLabel}`;

  const blocks: string[] = [];
  blocks.push(`${periodPhrase}, latest at ${latestTime}.`);

  const laterBatch = uniqueLeads.filter((l) => l.hourIst >= 11);
  const morningBatch = uniqueLeads.filter((l) => l.hourIst < 11);

  if (laterBatch.length > 0 && morningBatch.length > 0) {
    blocks.push(
      ['Midday / afternoon:', ...laterBatch.slice(0, 12).map((l) => `• ${l.name} (${l.timeLabelIst})`)].join('\n')
    );
    blocks.push(
      `Early morning: ${morningBatch
        .slice(0, 12)
        .map((l) => l.name)
        .join(', ')}.`
    );
  } else {
    blocks.push(
      uniqueLeads
        .slice(0, 15)
        .map((l) => `• ${l.name} — ${l.campaign} (${l.timeLabelIst})`)
        .join('\n')
    );
  }

  if (repeatCount > 0) {
    blocks.push(
      `That's ${pings.length} lead pings, with ${repeatCount} repeat${repeatCount === 1 ? '' : 's'}: ${repeatNotes.slice(0, 5).join(', ')}.`
    );
  }

  blocks.push(
    `Campaign split: ${campaignSplit}. Want me to list their phone numbers or draft a follow-up to any of them?`
  );

  return blocks.join('\n\n');
}

async function callN8nMultiAgentRouter(params: {
  prompt: string;
  state: ClawWorkspace;
  whatsappHistory: string;
  workspaceContext: string;
}): Promise<N8nRouterResponse | null> {
  const url = (process.env.N8N_ROUTER_WEBHOOK_URL || DEFAULT_N8N_ROUTER_URL).trim();
  if (!url || url.toLowerCase() === 'off' || url.toLowerCase() === 'disabled') {
    return null;
  }

  const now = new Date();
  const todayIsoDate = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const todayPrettyIst = now.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const todayIst = `${todayPrettyIst} (${todayIsoDate})`;
  const istTime24 = now.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const nowIst = `${todayIsoDate}T${istTime24}+05:30`;
  const writingVoice = buildOwnerWritingVoice(params.state);

  // If the user says "send him ..." / "text her ..." / "reply to them ...", resolve the exact contact discussed in the previous turn FIRST!
  const referencedContact = resolveReferencedContactFromHistory(params.state, params.prompt);

  // Only inject active pending draft context when:
  // (a) the user is NOT asking a read-only question, AND
  // (b) the user hasn't just switched to a DIFFERENT contact (e.g. asked about Pavana after an older Sendil draft!)
  const isReadOnly = isReadOnlyInfoQuery(params.prompt);
  const rawPendingDraft = !isReadOnly
    ? (params.state.approvals || []).find(
        (a) => a.status === 'pending' && Date.now() - Date.parse(a.createdAt || '0') < 60 * 60 * 1000
      )
    : undefined;
  const refMatchesDifferentContact = Boolean(
    referencedContact &&
      rawPendingDraft &&
      normalizeDigits(referencedContact.phone).slice(-10) !==
        normalizeDigits(rawPendingDraft.targetPhone || '').slice(-10)
  );
  const recentPendingDraft = refMatchesDifferentContact ? undefined : rawPendingDraft;
  const pendingDraftBanner = recentPendingDraft
    ? `[ACTIVE PENDING DRAFT awaiting approval/edit]\nRecipient: ${recentPendingDraft.targetName}${recentPendingDraft.targetPhone ? ` (+${recentPendingDraft.targetPhone})` : ''}${recentPendingDraft.targetEmail ? ` (${recentPendingDraft.targetEmail})` : ''}\nChannel: ${recentPendingDraft.channel || 'whatsapp'}\nCurrent Draft Message: "${recentPendingDraft.message}"\nReason: ${recentPendingDraft.reason || ''}`
    : '';
  const historyBlock = [buildConversationHistoryBlock(params.state), pendingDraftBanner]
    .filter(Boolean)
    .join('\n\n');

  const contactMap = new Map<string, { name: string; phone: string; isGroup: boolean }>();
  if (referencedContact) {
    contactMap.set(referencedContact.phone || referencedContact.name, {
      name: referencedContact.name,
      phone: referencedContact.phone,
      isGroup: false,
    });
  }

  // Only match non-stop words from the prompt (and recent history fallback) so verbs like "send" NEVER match "Sendil"!
  const promptWords = params.prompt
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
  const historyWords = `${recentPendingDraft?.targetName || ''} ${historyBlock.slice(-360)}`
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
  const words = [...promptWords, ...historyWords];

  for (const w of words) {
    for (const c of findMatchingChats(params.state, w)) {
      if (isQoneSelfBotOrOwner(params.state, c.phone || '')) continue;
      if (!contactMap.has(c.id)) {
        contactMap.set(c.id, { name: c.name, phone: c.phone || '', isGroup: Boolean(c.isGroup) });
      }
    }
    // Also search the full synced WhatsApp address book (even contacts with no recent chat!)
    const wLower = w.toLowerCase();
    for (const saved of params.state.contacts || []) {
      if (isQoneSelfBotOrOwner(params.state, saved.phone)) continue;
      const nmLower = saved.name.toLowerCase();
      if (
        nmLower === wLower ||
        nmLower.split(/[^a-z0-9]+/).some((tok) => tok.length >= 3 && (tok === wLower || (wLower.length >= 4 && tok.startsWith(wLower)) || (wLower.length >= 4 && editDistance(wLower, tok) <= 1)))
      ) {
        if (!contactMap.has(saved.phone)) {
          contactMap.set(saved.phone, { name: saved.name, phone: saved.phone, isGroup: false });
        }
      }
    }
  }
  for (const c of params.state.chats
    .filter((ch) => ch.permission !== 'blocked' && !ch.archived && !ch.isGroup && !isQoneSelfBotOrOwner(params.state, ch.phone || ''))
    .slice(0, 15)) {
    if (!contactMap.has(c.id)) {
      contactMap.set(c.id, { name: c.name, phone: c.phone || '', isGroup: false });
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: params.prompt,
        ownerName: params.state.settings.ownerName,
        todayIst,
        nowIst,
        writingVoice,
        referencedContact: referencedContact || null,
        pendingDraft: recentPendingDraft
          ? {
              id: recentPendingDraft.id,
              channel: recentPendingDraft.channel || 'whatsapp',
              targetName: recentPendingDraft.targetName,
              targetPhone: recentPendingDraft.targetPhone,
              targetEmail: recentPendingDraft.targetEmail || '',
              message: recentPendingDraft.message,
              reason: recentPendingDraft.reason || '',
            }
          : null,
        conversationHistory: historyBlock,
        whatsappHistory: params.whatsappHistory,
        workspaceContext: params.workspaceContext,
        contacts: Array.from(contactMap.values()).slice(0, 25),
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as N8nRouterResponse | null;
    if (!data || data.ok === false) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface SendDispatchResult {
  ok: boolean;
  error?: string;
}

export async function dispatchWhatsAppSend(
  phone: string,
  message: string,
  userId = 'owner'
): Promise<SendDispatchResult> {
  const digits = phone.replace(/\D/g, '');
  if (!digits) {
    return { ok: false, error: 'Missing target phone number.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(WORKER_SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, phone: digits, message }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        error: text || `WhatsApp worker returned HTTP ${res.status}`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (data.ok === false) {
      return { ok: false, error: data.error || 'WhatsApp worker rejected send.' };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach WhatsApp worker';
    return {
      ok: false,
      error: `WhatsApp worker offline (${msg}). Start worker on 127.0.0.1:3011 to deliver live messages.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

function formatIstNow(): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}

function normalizeDigits(val: string): string {
  return val.replace(/\D/g, '');
}

function normalizeWhatsAppPhone(val: string): string {
  const d = val.replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  return d;
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      dp[j] =
        a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

function findMatchingChats(state: ClawWorkspace, target: string): ClawChat[] {
  const clean = target.trim().toLowerCase();
  const digits = normalizeDigits(target);
  if (!clean && !digits) return [];

  const scored: Array<{ chat: ClawChat; score: number }> = [];
  for (const c of state.chats) {
    if (c.permission === 'blocked' || c.archived) continue;
    if (isQoneSelfBotOrOwner(state, c.phone || '')) continue;
    const nameLower = c.name.toLowerCase();
    const phoneDigits = normalizeDigits(c.phone || '');
    let score = 0;

    if (digits.length >= 7 && phoneDigits.endsWith(digits.slice(-10))) {
      score += 120;
    }
    if (nameLower === clean) {
      score += 110;
    } else if (clean.length >= 2 && nameLower.includes(clean)) {
      score += 75;
    } else if (clean.length >= 3 && clean.includes(nameLower) && nameLower.length >= 3) {
      score += 65;
    } else if (clean.length >= 3) {
      const nameTokens = nameLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      const queryTokens = clean.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      for (const qt of queryTokens) {
        for (const nt of nameTokens) {
          if (nt === qt) score += 70;
          else if (nt.startsWith(qt) || qt.startsWith(nt)) score += 50;
          else if (editDistance(qt, nt) === 1) score += 45;
          else if (qt.length >= 5 && editDistance(qt, nt) === 2) score += 25;
        }
      }
    }

    if (score > 0) {
      if (!c.isGroup) score += 20;
      scored.push({ chat: c, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Date.parse(b.chat.lastTimestamp || '0') - Date.parse(a.chat.lastTimestamp || '0');
  });

  return scored.slice(0, 5).map((s) => s.chat);
}

function findMatchingChat(state: ClawWorkspace, target: string): ClawChat | undefined {
  return findMatchingChats(state, target)[0];
}

export function buildCommitmentRadar(state: ClawWorkspace): string {
  const activeChats = state.chats.filter(
    (c) => c.permission !== 'blocked' && !c.archived && !isPromotionalChat(c, state.settings.ownerPhone)
  );
  const needsYou = activeChats.filter((c) => c.triage === 'needs_you');
  const waiting = activeChats.filter((c) => c.triage === 'waiting');
  const later = activeChats.filter((c) => c.triage === 'later');
  const pendingApprovals = state.approvals.filter((a) => a.status === 'pending');

  const lines: string[] = [
    `*${state.settings.brandName} — Commitment Radar & Triage*`,
    `_${formatIstNow()} IST_`,
    '',
    `*Needs You (${needsYou.length})*`,
  ];

  if (needsYou.length === 0) {
    lines.push('• Clear — no chats urgently waiting on your reply.');
  } else {
    for (const c of needsYou.slice(0, 8)) {
      const note = c.commitmentNote ? ` — ${c.commitmentNote}` : '';
      const snippet = c.lastMessage ? ` ("${c.lastMessage.slice(0, 80)}")` : '';
      lines.push(`• *${c.name}* (${c.phone || 'no phone'})${note}${snippet}`);
    }
  }

  lines.push('', `*Waiting On Others (${waiting.length})*`);
  if (waiting.length === 0) {
    lines.push('• None currently marked as waiting.');
  } else {
    for (const c of waiting.slice(0, 8)) {
      const note = c.commitmentNote ? ` — ${c.commitmentNote}` : '';
      lines.push(`• *${c.name}*${note}`);
    }
  }

  lines.push('', `*Later / Parked:* ${later.length} chat(s)`);
  lines.push(`*Pending Approvals:* ${pendingApprovals.length} draft(s)`);

  if (pendingApprovals.length > 0) {
    const latest = pendingApprovals[0];
    lines.push(
      `  ↳ Latest draft to *${latest.targetName}*: "${latest.message.slice(0, 90)}" (reply *approve* or *reject*)`
    );
  }

  return lines.join('\n');
}

export function buildMorningBriefing(state: ClawWorkspace): string {
  const activeChats = state.chats.filter(
    (c) => c.permission !== 'blocked' && !c.archived && !isPromotionalChat(c, state.settings.ownerPhone)
  );
  const needsYou = activeChats.filter((c) => c.triage === 'needs_you');
  const waiting = activeChats.filter((c) => c.triage === 'waiting');
  const later = activeChats.filter((c) => c.triage === 'later');
  const pendingApprovals = state.approvals.filter((a) => a.status === 'pending');
  const activeMissions = state.missions.filter(
    (m) => m.status === 'active' || m.status === 'waiting_reply' || m.status === 'escalated'
  );

  const lines: string[] = [
    `*Good Morning, ${state.settings.ownerName}*`,
    `*${state.settings.brandName} Executive Briefing* • _${formatIstNow()} IST_`,
    '',
    `*1. Needs Your Reply (${needsYou.length})*`,
  ];

  if (needsYou.length === 0) {
    lines.push('• Inbox zero on priority chats.');
  } else {
    for (const c of needsYou.slice(0, 6)) {
      const detail = c.commitmentNote || c.lastMessage || 'Follow up needed';
      lines.push(`• *${c.name}*: ${detail.slice(0, 100)}`);
    }
  }

  lines.push('', `*2. Waiting / Commitments (${waiting.length})*`);
  if (waiting.length === 0) {
    lines.push('• No open commitments waiting on others.');
  } else {
    for (const c of waiting.slice(0, 5)) {
      lines.push(`• *${c.name}*: ${(c.commitmentNote || c.lastMessage || 'Awaiting response').slice(0, 90)}`);
    }
  }

  lines.push('', `*3. Pending Approval Drafts (${pendingApprovals.length})*`);
  if (pendingApprovals.length === 0) {
    lines.push('• No drafts awaiting approval.');
  } else {
    for (const a of pendingApprovals.slice(0, 4)) {
      lines.push(`• To *${a.targetName}*: "${a.message.slice(0, 85)}"`);
    }
  }

  lines.push('', `*4. Active Missions (${activeMissions.length})*`);
  if (activeMissions.length === 0) {
    lines.push('• No active multi-day missions right now.');
  } else {
    for (const m of activeMissions.slice(0, 5)) {
      lines.push(`• *${m.title}* [${m.status}] — ${m.targetName || 'Unassigned'} (Due: ${m.deadlineIst || 'TBD'})`);
    }
  }

  const enabledAssistantSkillsCount = state.assistantSkills.filter((s) => s.enabled).length;
  lines.push(
    '',
    `_Parked: ${later.length} chats • Wiki entries: ${state.wiki.length} • Active Skills: ${enabledAssistantSkillsCount}_`
  );

  return lines.join('\n');
}

function searchWiki(state: ClawWorkspace, query: string): WikiEntry[] {
  const terms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);

  if (terms.length === 0) return state.wiki.slice(0, 3);

  const scored = state.wiki
    .map((entry) => {
      const hay = `${entry.title} ${entry.category} ${entry.content} ${entry.tags.join(' ')}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (entry.title.toLowerCase().includes(term)) score += 3;
        if (entry.tags.some((t) => t.toLowerCase().includes(term))) score += 2;
        if (hay.includes(term)) score += 1;
      }
      return { entry, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, 4).map((s) => s.entry);
}

function searchChats(state: ClawWorkspace, query: string): ClawChat[] {
  const terms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  if (terms.length === 0) return [];

  return state.chats
    .filter((c) => c.permission !== 'blocked' && !c.archived)
    .filter((c) => {
      const hay = `${c.name} ${c.phone} ${c.commitmentNote || ''} ${c.lastMessage}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    })
    .slice(0, 4);
}

function formatIstTimestamp(iso?: string): string {
  if (!iso) return 'unknown time';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'fopm', 'that', 'this', 'what', 'when', 'where', 'who', 'why', 'how',
  'did', 'does', 'have', 'has', 'had', 'was', 'were', 'are', 'you', 'your', 'about', 'tell', 'show',
  'give', 'find', 'check', 'any', 'all', 'last', 'chat', 'chats', 'message', 'messages', 'whatsapp',
  'sent', 'received', 'please', 'can', 'could', 'would', 'should', 'into', 'they', 'them', 'their',
  // Critical action verbs, pronouns, adjectives & time words so "send" NEVER matches "Sendil" or "some" matches "Somesh"!
  'send', 'sending', 'text', 'ping', 'call', 'reply', 'draft', 'write', 'ask', 'say', 'saying', 'make',
  'some', 'something', 'him', 'her', 'his', 'hers', 'person', 'guy', 'contact', 'engaging', 'friendly',
  'polite', 'nice', 'short', 'quick', 'casual', 'formal', 'warm', 'good', 'cool', 'great', 'best',
  'follow', 'followup', 'update', 'reminder', 'remind', 'schedule', 'today', 'tomorrow', 'yesterday',
  'morning', 'afternoon', 'evening', 'night', 'later', 'now', 'soon', 'again', 'bro', 'sir', 'madam',
  'thanks', 'thank', 'hello', 'hey', 'new', 'old', 'previous', 'recent', 'latest', 'instead', 'change',
  'edit', 'modify', 'rephrase', 'rewrite', 'quotation', 'quote', 'price', 'rupees', 'piece', 'office',
]);

/**
 * Resolves a pronoun ("him", "her", "them", "that person") in the latest prompt back to
 * the exact contact discussed in the immediately preceding conversation turns!
 */
function resolveReferencedContactFromHistory(
  state: ClawWorkspace,
  prompt: string
): { name: string; phone: string } | null {
  const hasPronoun = /\b(him|her|them|his|hers|that\s+person|same\s+(?:person|contact|guy))\b/i.test(prompt);
  if (!hasPronoun) return null;

  // If the prompt itself already names a specific contact, don't override it
  const promptTokens = prompt
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w.toLowerCase()));
  for (const tok of promptTokens) {
    const direct = findMatchingChats(state, tok);
    if (direct.length > 0 && !direct[0].isGroup) {
      return null;
    }
  }

  // Walk recent conversation turns from NEWEST to OLDEST and find the most recently discussed real contact
  const recentTurns = [...(state.agentHistory || [])].slice(-6).reverse();
  for (const turn of recentTurns) {
    const text = turn.text || '';
    // Check explicit phone number in turn first
    const phoneHit = text.match(/\+?91\d{10}|\b[6-9]\d{9}\b/);
    if (phoneHit) {
      const digits = normalizeWhatsAppPhone(phoneHit[0]);
      if (!isQoneSelfBotOrOwner(state, digits)) {
        const chatHit = state.chats.find(
          (c) => !c.archived && normalizeDigits(c.phone || '').endsWith(digits.slice(-10))
        );
        if (chatHit) return { name: chatHit.name, phone: chatHit.phone };
      }
    }
    // Check contact names in synced chats (preferring exact non-stop-word matches from that turn)
    const turnWords = text
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
    for (const w of turnWords) {
      const matches = findMatchingChats(state, w).filter((c) => !c.isGroup && c.phone);
      if (matches.length > 0) {
        return { name: matches[0].name, phone: matches[0].phone };
      }
    }
  }

  return null;
}

function buildRelevantWhatsAppHistoryContext(state: ClawWorkspace, rawPrompt: string): {
  contextBlock: string;
  matchedChats: Array<{ chat: ClawChat; matchedMessages: ClawChat['messages'] }>;
} {
  const allowedChats = state.chats.filter((c) => c.permission !== 'blocked' && !c.archived);
  if (allowedChats.length === 0) {
    return { contextBlock: 'WHATSAPP_HISTORY: (no chats synced yet)', matchedChats: [] };
  }

  // 1. Check if prompt carries an explicit UI context tag: [Context: Chat with <Name> ...]
  // Also if the user uses a pronoun ("send him ..."), include the referenced contact from the previous turn so their chat history is loaded!
  const ctxMatch = rawPrompt.match(/\[Context:\s*Chat with\s+([^(\]]+)/i);
  const refFromHistory = resolveReferencedContactFromHistory(state, rawPrompt);
  const activeChatName = ctxMatch
    ? ctxMatch[1].trim().toLowerCase()
    : refFromHistory
      ? refFromHistory.name.toLowerCase()
      : '';
  const strippedPrompt = rawPrompt.replace(/\[Context:[^\]]*\]/gi, '').trim();
  const lowerPrompt = strippedPrompt.toLowerCase();

  const rawKeywords = lowerPrompt
    .replace(/[^a-z0-9+\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  // Expand singular/plural stems (e.g. "leads" -> also match "lead", "meetings" -> "meeting")
  const keywordSet = new Set<string>();
  for (const w of rawKeywords) {
    keywordSet.add(w);
    if (w.length >= 4 && w.endsWith('s') && !w.endsWith('ss')) {
      keywordSet.add(w.slice(0, -1));
    }
    if (w.length >= 5 && w.endsWith('es')) {
      keywordSet.add(w.slice(0, -2));
    }
  }
  const keywords = Array.from(keywordSet);

  const wantsToday =
    /\btoday\b|\bbrief\b|\bbriefing\b|\boverall\b|\bsummary\b|\bsummarize\b|\brecent\b|\blatest\b|\bwhat happened\b/i.test(
      lowerPrompt
    );
  const wantsYesterday = /\byesterday\b/i.test(lowerPrompt);
  const now = new Date();
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const yesterdayStr = new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });

  const scored: Array<{
    chat: ClawChat;
    score: number;
    nameMatched: boolean;
    matchedMessages: ClawChat['messages'];
  }> = [];

  // Cross-match query keywords against the full saved phonebook (`state.contacts`) so even if a chat temporarily
  // displays a WhatsApp pushName like "paaavz", asking about "Pavana" STILL finds phone 919110847894 immediately!
  const matchedContactPhones = new Set<string>();
  for (const saved of state.contacts || []) {
    const nmLower = (saved.name || '').toLowerCase();
    const savedDigits = normalizeDigits(saved.phone || '');
    if (savedDigits.length < 10) continue;
    const nmParts = nmLower.split(/[^a-z0-9]+/).filter((p) => p.length >= 3);
    for (const kw of keywords) {
      if (kw.length < 3) continue;
      if (
        nmLower.includes(kw) ||
        nmParts.some((p) => p === kw || (kw.length >= 4 && (p.startsWith(kw) || editDistance(kw, p) <= 1)))
      ) {
        matchedContactPhones.add(savedDigits.slice(-10));
        break;
      }
    }
  }

  for (const chat of allowedChats) {
    let score = 0;
    let nameMatched = false;
    const chatNameLower = chat.name.toLowerCase();
    const chatPhoneDigits = normalizeDigits(chat.phone || chat.id);

    if (activeChatName && chatNameLower === activeChatName) {
      score += 100;
      nameMatched = true;
    }

    if (chatPhoneDigits.length >= 10 && matchedContactPhones.has(chatPhoneDigits.slice(-10))) {
      score += 85;
      nameMatched = true;
    }

    // Match contact/group name or phone directly in user's question (including fuzzy typos like Akash/Akarsh)
    if (chatNameLower.length >= 3 && lowerPrompt.includes(chatNameLower)) {
      score += 80;
      nameMatched = true;
    } else {
      const nameParts = chatNameLower.split(/[^a-z0-9]+/).filter((p) => p.length >= 3);
      for (const part of nameParts) {
        for (const kw of keywords) {
          if (kw.length < 3) continue;
          if (part === kw) {
            score += 65;
            nameMatched = true;
          } else if (part.startsWith(kw) || kw.startsWith(part)) {
            score += 40;
            nameMatched = true;
          } else if (editDistance(kw, part) === 1) {
            score += 38;
            nameMatched = true;
          }
        }
      }
    }

    if (nameMatched && !chat.isGroup) {
      // Strongly prefer direct 1-to-1 chats over group alerts when asking about a person
      score += 45;
    }

    if (chatPhoneDigits.length >= 7 && lowerPrompt.replace(/[^\d]/g, '').includes(chatPhoneDigits.slice(-7))) {
      score += 60;
      nameMatched = true;
    }

    // Search across EVERY message in this chat (cap total body hit bonus so a body mention NEVER outranks a real contact name match!)
    const hitMessages: ClawChat['messages'] = [];
    let bodyScoreAdded = 0;
    for (const m of chat.messages || []) {
      const bodyLower = (m.body || '').toLowerCase();
      let msgHits = 0;
      for (const kw of keywords) {
        if (kw.length >= 3 && bodyLower.includes(kw)) {
          msgHits++;
        }
      }
      if (msgHits > 0) {
        if (bodyScoreAdded < 30) {
          const add = Math.min(30 - bodyScoreAdded, msgHits * 6);
          score += add;
          bodyScoreAdded += add;
        }
        hitMessages.push(m);
      } else if (wantsToday || wantsYesterday) {
        const d = new Date(m.timestamp);
        if (!Number.isNaN(d.getTime())) {
          const msgDay = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          if ((wantsToday && msgDay === todayStr) || (wantsYesterday && msgDay === yesterdayStr)) {
            if (bodyScoreAdded < 18) {
              score += 6;
              bodyScoreAdded += 6;
            }
            hitMessages.push(m);
          }
        }
      }
    }

    if (score > 0) {
      // Skip promotional / automated chats unless the user explicitly asked for that brand by name
      if (!nameMatched && isPromotionalChat(chat, state.settings.ownerPhone)) {
        continue;
      }
      scored.push({
        chat,
        score,
        nameMatched,
        matchedMessages: hitMessages.length > 0 ? hitMessages.slice(-25) : (chat.messages || []).slice(-25),
      });
    }
  }

  scored.sort((a, b) => {
    if (wantsToday && !a.nameMatched && !b.nameMatched) {
      return Date.parse(b.chat.lastTimestamp || '0') - Date.parse(a.chat.lastTimestamp || '0');
    }
    // Contact NAME matches (e.g. "Pavana Office") ALWAYS rank above unrelated chats that only mention the name in text!
    if (a.nameMatched !== b.nameMatched) return a.nameMatched ? -1 : 1;
    if (a.nameMatched && b.nameMatched && a.chat.isGroup !== b.chat.isGroup) {
      return a.chat.isGroup ? 1 : -1;
    }
    if (b.score !== a.score) return b.score - a.score;
    return Date.parse(b.chat.lastTimestamp || '0') - Date.parse(a.chat.lastTimestamp || '0');
  });

  const maxChats = wantsToday ? 15 : 8;
  const top = scored.slice(0, maxChats);

  // If no specific match, still give the LLM the 8 most recently active non-promotional chats
  const selected =
    top.length > 0
      ? top
      : allowedChats
          .filter((c) => !isPromotionalChat(c, state.settings.ownerPhone))
          .slice(0, 8)
          .map((chat) => ({
            chat,
            score: 1,
            nameMatched: false,
            matchedMessages: (chat.messages || []).slice(-12),
          }));

  const sections: string[] = [
    `WHATSAPP_MESSAGE_HISTORY (Today IST is ${todayStr}. Total synced chats: ${allowedChats.length}, showing ${selected.length} most relevant threads with exact original IST dates & times):`,
  ];

  for (const item of selected) {
    const msgs =
      item.nameMatched || item.score >= 50
        ? (item.chat.messages || []).slice(-30)
        : item.matchedMessages.slice(-15);
    const lines = msgs.map((m) => {
      const who =
        m.direction === 'outbound'
          ? 'You'
          : item.chat.isGroup && m.senderName
            ? m.senderName
            : item.chat.name;
      return `  [${formatIstTimestamp(m.timestamp)} IST] ${who}: ${m.body.replace(/\s+/g, ' ').slice(0, 320)}`;
    });
    const kindLabel = item.chat.isGroup ? 'GROUP' : 'DIRECT 1-to-1';
    sections.push(
      `--- ${kindLabel} CHAT: ${item.chat.name}${item.chat.phone ? ` (+${item.chat.phone})` : ''} (${item.chat.messages.length} total messages synced) ---\n${lines.join('\n') || '  (no messages)'}`
    );
  }

  return {
    contextBlock: sections.join('\n\n'),
    matchedChats: top.map((t) => ({ chat: t.chat, matchedMessages: t.matchedMessages })),
  };
}

function buildWorkspaceContext(state: ClawWorkspace): string {
  const needsYou = state.chats
    .filter(
      (c) =>
        c.permission !== 'blocked' &&
        !c.archived &&
        !isPromotionalChat(c, state.settings.ownerPhone) &&
        c.triage === 'needs_you'
    )
    .slice(0, 10)
    .map(
      (c) =>
        `- ${c.name} (${c.phone}) [last ${c.lastDirection} at ${formatIstTimestamp(c.lastTimestamp)} IST]: ${c.commitmentNote || c.lastMessage}`
    )
    .join('\n');

  const waiting = state.chats
    .filter(
      (c) =>
        c.permission !== 'blocked' &&
        !c.archived &&
        !isPromotionalChat(c, state.settings.ownerPhone) &&
        c.triage === 'waiting'
    )
    .slice(0, 10)
    .map(
      (c) =>
        `- ${c.name} (${c.phone}) [last ${c.lastDirection} at ${formatIstTimestamp(c.lastTimestamp)} IST]: ${c.commitmentNote || c.lastMessage}`
    )
    .join('\n');

  const missions = state.missions
    .slice(0, 8)
    .map((m) => `- ${m.title} [${m.status}] target=${m.targetName} deadline=${m.deadlineIst}: ${m.goal}`)
    .join('\n');

  const wiki = state.wiki
    .slice(0, 12)
    .map((w) => `- [${w.category}] ${w.title}: ${w.content}${w.url ? ` (${w.url})` : ''}`)
    .join('\n');

  const pendingApprovals = state.approvals
    .filter((a) => a.status === 'pending')
    .slice(0, 5)
    .map((a) => `- id=${a.id} to=${a.targetName} (${a.targetPhone}): "${a.message}"`)
    .join('\n');

  const meetingContexts = (state.meetingContexts || [])
    .slice(0, 6)
    .map(
      (c) =>
        `- [${c.source}] ${c.title}${c.clientName ? ` (Client: ${c.clientName})` : ''}: ${c.summary}${
          c.commitments.length > 0
            ? ` | Commitments: ${c.commitments.map((cm) => `${cm.owner}: ${cm.task} (${cm.deadline || 'TBD'})`).join('; ')}`
            : ''
        }`
    )
    .join('\n');

  const chatNotesBlock = Object.entries(state.chatNotes || {})
    .slice(0, 12)
    .map(([chat, note]) => `- ${chat}: ${note}`)
    .join('\n');

  return [
    `OWNER: ${state.settings.ownerName} (${state.settings.ownerPhone})`,
    `TIMEZONE: ${state.settings.timezone || 'Asia/Kolkata'}`,
    `GLOBAL_SEND_POLICY: ${
      state.settings.globalSendPolicy === 'never'
        ? 'NEVER (all outbound sends are paused)'
        : 'ASK_FIRST (require owner approval before sending)'
    }`,
    `APPROVAL_FIRST_MODE: ${state.settings.approvalFirstMode ? 'ON (never send without owner approval)' : 'OFF'}`,
    `NEEDS_YOU_CHATS:\n${needsYou || '(none)'}`,
    `WAITING_CHATS:\n${waiting || '(none)'}`,
    `PENDING_APPROVALS:\n${pendingApprovals || '(none)'}`,
    `MISSIONS:\n${missions || '(none)'}`,
    `MEETING_AND_CALL_CONTEXTS:\n${meetingContexts || '(none)'}`,
    `CHAT_PRIVATE_NOTES:\n${chatNotesBlock || '(none)'}`,
    `PERSONAL_WIKI:\n${wiki || '(none)'}`,
  ].join('\n\n');
}

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_google_connect_link',
      description:
        'Return the 1-click Google OAuth link so the user can connect Gmail, Google Sheets, Google Calendar, and Google Drive directly from WhatsApp.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_gmail',
      description:
        'Search or read the user’s Gmail inbox (e.g., unread emails, recent emails, emails from a person or about a topic).',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Gmail search query such as "is:unread in:inbox", "in:inbox", "from:vishak", or "invoice".',
          },
          maxResults: { type: 'number', description: 'Number of emails to fetch (default 6, max 10).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_email_for_approval',
      description:
        'Draft an email to send via Gmail. ALWAYS drafts for explicit owner approval first — NEVER sends automatically.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient email address.' },
          subject: { type: 'string', description: 'Concise, clear email subject line.' },
          body: { type: 'string', description: 'Well-written email body ready to send.' },
        },
        required: ['to', 'subject', 'body'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_google_sheets',
      description: 'List the user’s Google Sheets spreadsheets (optionally filtered by name).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Optional name filter for spreadsheets.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_google_sheet',
      description: 'Read rows from a specific Google Sheet by its name.',
      parameters: {
        type: 'object',
        properties: {
          sheetName: { type: 'string', description: 'Name or partial name of the Google Sheet.' },
          range: { type: 'string', description: 'Optional A1 range, default "A1:H20".' },
        },
        required: ['sheetName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_calendar_events',
      description: 'List upcoming meetings and events from the user’s Google Calendar.',
      parameters: {
        type: 'object',
        properties: {
          daysAhead: { type: 'number', description: 'How many days ahead to check (default 7).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_google_drive',
      description:
        'List or search files, folders, Google Forms, Google Docs, Google Sheets, Google Slides, PDFs, or images in the user’s Google Drive and return clickable links. IMPORTANT: To list all folders, set fileType="folder" and leave query empty! To list all Google Forms, set fileType="form" and leave query empty!',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Optional file/folder name filter. Leave empty ("") when listing all folders, all forms, or recent files!',
          },
          fileType: {
            type: 'string',
            enum: ['all', 'folder', 'form', 'document', 'spreadsheet', 'presentation', 'pdf', 'image'],
            description:
              'Filter by Drive item type: "folder" for Drive folders, "form" for Google Forms, "document" for Google Docs, "spreadsheet" for Google Sheets, "presentation" for Google Slides, "pdf" for PDFs, "image" for images, or "all".',
          },
          maxResults: {
            type: 'number',
            description: 'Maximum items to return (default 20, max 30).',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_calendar_event',
      description:
        'Book/schedule a new Google Calendar meeting (automatically generates a Google Meet link by default).',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Meeting title/subject.' },
          startIso: {
            type: 'string',
            description: 'Start date/time in ISO 8601 with +05:30 IST offset (e.g. 2026-12-17T16:00:00+05:30).',
          },
          endIso: { type: 'string', description: 'Optional end date/time ISO 8601 (defaults to +30 mins).' },
          attendeeEmails: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional attendee email addresses.',
          },
          description: { type: 'string', description: 'Optional agenda or notes.' },
        },
        required: ['summary', 'startIso'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_calendar_event',
      description: 'Cancel/delete a Google Calendar event by its eventId (call list_calendar_events first to get the ID).',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: 'The Google Calendar event ID to cancel.' },
        },
        required: ['eventId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_google_contact',
      description: 'Save a contact (name, phone, email) to the user’s Google Contacts and Qone contact directory.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Full contact name.' },
          phone: { type: 'string', description: 'Phone number with country code (e.g. +919110847894).' },
          email: { type: 'string', description: 'Optional email address.' },
          note: { type: 'string', description: 'Optional note/role.' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the live web for real-time facts, news, pricing, competitors, or research questions using OpenAI web search.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Clear search query.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_and_send_image',
      description:
        'Generate an AI image, poster, or graphic from a prompt and deliver it directly into the owner’s WhatsApp chat.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Detailed visual prompt for the image to generate.' },
          caption: { type: 'string', description: 'Short WhatsApp caption for the generated image.' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_and_send_voice_note',
      description:
        'Generate a natural spoken AI voice note (audio) from text and deliver it directly into the owner’s WhatsApp chat.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The exact script to speak in the voice note.' },
          voice: {
            type: 'string',
            description: 'Optional voice: alloy, echo, fable, onyx, nova, shimmer (default nova).',
          },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'append_google_sheet_row',
      description: 'Append a new row of values to a Google Sheet by its name (great for expense logs, leads, and trackers).',
      parameters: {
        type: 'object',
        properties: {
          sheetName: { type: 'string', description: 'Name or partial name of the Google Sheet.' },
          values: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ordered cell values for the new row.',
          },
        },
        required: ['sheetName', 'values'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_and_send_pdf_report',
      description:
        'Generate a branded PDF report, brief, receipt, or summary table and deliver it directly into the owner’s WhatsApp chat as a PDF document.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Report title.' },
          subtitle: { type: 'string', description: 'Short subtitle.' },
          bullets: {
            type: 'array',
            items: { type: 'string' },
            description: 'Key bullet points or findings.',
          },
          summary: { type: 'string', description: 'Executive summary paragraph.' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_whatsapp_poll',
      description: 'Send a native tap-to-vote WhatsApp poll to a contact or group.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact/group name or phone.' },
          question: { type: 'string', description: 'Poll question.' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: '2 to 10 poll options.',
          },
        },
        required: ['targetNameOrPhone', 'question', 'options'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_whatsapp_location',
      description: 'Send a clickable WhatsApp map location pin to a contact or group.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact/group name or phone.' },
          latitude: { type: 'number', description: 'Latitude in decimal degrees (e.g. 12.9716).' },
          longitude: { type: 'number', description: 'Longitude in decimal degrees (e.g. 77.5946).' },
          name: { type: 'string', description: 'Location title (e.g. BrandMint AI Office).' },
          address: { type: 'string', description: 'Optional street address.' },
        },
        required: ['targetNameOrPhone', 'latitude', 'longitude'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_batch_whatsapp_for_approval',
      description:
        'Stage ONE batch approval card to send a message to multiple WhatsApp contacts at once. NEVER sends automatically — requires 1-click 👍 approval. Warns clearly if > 15 recipients.',
      parameters: {
        type: 'object',
        properties: {
          recipientNamesOrPhones: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of contact names or phone numbers.',
          },
          message: { type: 'string', description: 'Polished second-person WhatsApp message to send to the batch.' },
        },
        required: ['recipientNamesOrPhones', 'message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_google_drive_folder',
      description: 'Create a new folder in the user’s Google Drive (optionally inside an existing parent folder).',
      parameters: {
        type: 'object',
        properties: {
          folderName: { type: 'string', description: 'Name of the new Google Drive folder.' },
          parentFolderName: { type: 'string', description: 'Optional parent folder name.' },
        },
        required: ['folderName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_drive_folder_contents',
      description: 'List all files and subfolders inside a specific Google Drive folder by folder name.',
      parameters: {
        type: 'object',
        properties: {
          folderName: { type: 'string', description: 'Name or partial name of the Drive folder.' },
        },
        required: ['folderName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'share_google_drive_file',
      description: 'Share a Google Drive file or folder with a specific email address.',
      parameters: {
        type: 'object',
        properties: {
          fileNameOrId: { type: 'string', description: 'File/folder name or Drive file ID.' },
          email: { type: 'string', description: 'Recipient email address.' },
          role: { type: 'string', enum: ['reader', 'commenter', 'writer'], description: 'Permission role (default reader).' },
        },
        required: ['fileNameOrId', 'email'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_google_doc',
      description: 'Create a brand-new Google Doc with formatted text content and return its clickable link.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Document title.' },
          content: { type: 'string', description: 'Full text content of the Google Doc.' },
          folderName: { type: 'string', description: 'Optional Drive folder to place the doc into.' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_google_sheet',
      description: 'Create a brand-new Google Sheet spreadsheet with column headers and optional initial rows.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Spreadsheet title.' },
          headers: { type: 'array', items: { type: 'string' }, description: 'Column header names.' },
          rows: {
            type: 'array',
            items: { type: 'array', items: { type: 'string' } },
            description: 'Optional initial data rows.',
          },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_full_gmail_message',
      description: 'Read the full email body (not just snippet) of a specific Gmail message by messageId (call search_gmail first to get the ID).',
      parameters: {
        type: 'object',
        properties: {
          messageId: { type: 'string', description: 'Gmail message ID returned by search_gmail.' },
        },
        required: ['messageId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reschedule_calendar_event',
      description: 'Reschedule or update a Google Calendar event (call list_calendar_events first to get its eventId).',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: 'Google Calendar event ID.' },
          summary: { type: 'string', description: 'Optional updated meeting title.' },
          startIso: { type: 'string', description: 'New start ISO 8601 datetime with +05:30 IST offset.' },
          endIso: { type: 'string', description: 'Optional new end ISO 8601 datetime.' },
        },
        required: ['eventId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sync_google_meet_transcripts',
      description: 'Scan Google Drive for recent Google Meet transcripts / Gemini meeting notes and ingest them into Qone Flow Meeting Context Vault.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_table_as_image',
      description: 'Render a structured data table (e.g., Google Sheet rows, lead pipeline, or comparison table) as a crisp PNG image and send it directly into the owner’s WhatsApp chat so it never wraps awkwardly.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Table card title.' },
          subtitle: { type: 'string', description: 'Short subtitle.' },
          headers: { type: 'array', items: { type: 'string' }, description: 'Column headers (up to 7).' },
          rows: {
            type: 'array',
            items: { type: 'array', items: { type: 'string' } },
            description: 'Table rows (up to 20).',
          },
        },
        required: ['title', 'headers', 'rows'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'trigger_n8n_workflow',
      description: 'Trigger one of the user’s registered self-hosted n8n workflows by name and return its output.',
      parameters: {
        type: 'object',
        properties: {
          workflowName: { type: 'string', description: 'Name or partial name of the registered n8n workflow.' },
          payload: { type: 'object', description: 'Optional JSON parameters to send to the n8n webhook.' },
        },
        required: ['workflowName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_whatsapp_event',
      description: 'Send a native WhatsApp Event RSVP card (with title, date/time, and Google Meet or location link) to a contact or group.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact/group name or phone.' },
          name: { type: 'string', description: 'Event title.' },
          description: { type: 'string', description: 'Optional agenda or Google Meet link.' },
          startIso: { type: 'string', description: 'Start date/time in ISO 8601 with +05:30 IST offset.' },
          locationName: { type: 'string', description: 'Optional location or "Google Meet".' },
        },
        required: ['targetNameOrPhone', 'name', 'startIso'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_whatsapp_for_approval',
      description:
        'Draft a WhatsApp message to a contact or phone number. ALWAYS creates an approval draft first — NEVER sends automatically. CRITICAL: Rewrite the user\'s instruction into a natural, polite, ready-to-send SECOND-PERSON message addressed directly to the recipient (e.g. "Hi Akash, could you please schedule a meeting at 2:30 PM today?"). NEVER copy third-person instructions like "that he has to..." verbatim.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Exact contact name (as in WhatsApp) or phone number.' },
          message: {
            type: 'string',
            description:
              'A polished, natural SECOND-PERSON WhatsApp message addressed directly to the recipient, ready to send as-is.',
          },
        },
        required: ['targetNameOrPhone', 'message'],
      },
    },
  },
];

async function executeAgentTool(
  state: ClawWorkspace,
  source: 'self_chat' | 'mission' | 'automation' | 'web_agent',
  toolName: string,
  args: Record<string, unknown>
): Promise<{ output: string; mutated: boolean; createdApproval?: ApprovalDraft }> {
  const now = new Date().toISOString();

  switch (toolName) {
    case 'get_google_connect_link': {
      const url = buildGoogleConnectUrl(state);
      const email = state.settings.googleOAuth?.email;
      return {
        output: JSON.stringify({
          connected: Boolean(email),
          email: email || null,
          connectUrl: url,
        }),
        mutated: false,
      };
    }

    case 'search_gmail': {
      const query = String(args.query || 'in:inbox');
      const maxResults = Math.min(10, Math.max(1, Number(args.maxResults) || 6));
      const res = await listGmailMessages(state, query, maxResults);
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }
        ),
        mutated: false,
      };
    }

    case 'draft_email_for_approval': {
      const to = String(args.to || '').trim();
      const subject = String(args.subject || 'Quick note').trim();
      const body = String(args.body || '').trim();
      if (!to || !body) {
        return { output: JSON.stringify({ ok: false, error: 'Recipient email and body are required.' }), mutated: false };
      }
      if (!state.settings.googleOAuth?.accessToken) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Gmail is not connected yet.',
            connectUrl: buildGoogleConnectUrl(state),
          }),
          mutated: false,
        };
      }
      const draft: ApprovalDraft = {
        id: `email-${Date.now()}`,
        channel: 'email',
        targetPhone: '',
        targetEmail: to,
        subject,
        targetName: to,
        message: body,
        reason: `Natural-language email request via ${source}`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: draft.id,
          to,
          subject,
          body,
          instruction: 'Show this draft clearly to the user and ask them to reply "send" or "👍" to send it via Gmail.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    case 'list_google_sheets': {
      const query = String(args.query || '');
      const res = await searchGoogleDriveFiles(state, query, 'application/vnd.google-apps.spreadsheet', 8);
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }
        ),
        mutated: false,
      };
    }

    case 'read_google_sheet': {
      const sheetName = String(args.sheetName || '').trim();
      const range = String(args.range || 'A1:H20');
      const searchRes = await searchGoogleDriveFiles(
        state,
        sheetName,
        'application/vnd.google-apps.spreadsheet',
        3
      );
      if (!searchRes.ok) {
        return {
          output: JSON.stringify({ ok: false, error: searchRes.error, connectUrl: buildGoogleConnectUrl(state) }),
          mutated: false,
        };
      }
      const sheet = searchRes.files?.[0];
      if (!sheet) {
        return { output: JSON.stringify({ ok: false, error: `No sheet found matching "${sheetName}".` }), mutated: false };
      }
      const rowsRes = await readGoogleSheetRows(state, sheet.id, range);
      return {
        output: JSON.stringify({
          ok: rowsRes.ok,
          sheetName: sheet.name,
          url: sheet.webViewLink,
          rows: rowsRes.rows?.slice(0, 20) || [],
          error: rowsRes.error,
        }),
        mutated: false,
      };
    }

    case 'list_calendar_events': {
      const daysAhead = Math.min(30, Math.max(1, Number(args.daysAhead) || 7));
      const res = await listCalendarEvents(state, daysAhead);
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }
        ),
        mutated: false,
      };
    }

    case 'search_google_drive': {
      const query = String(args.query || '');
      const mimeType = resolveDriveMimeType(args.fileType ? String(args.fileType) : undefined);
      const maxResults = Math.min(30, Math.max(1, Number(args.maxResults) || 20));
      const res = await searchGoogleDriveFiles(state, query, mimeType, maxResults);
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }
        ),
        mutated: false,
      };
    }

    case 'create_calendar_event': {
      const res = await createCalendarEvent(state, {
        summary: String(args.summary || 'Meeting').trim(),
        startIso: String(args.startIso || '').trim(),
        endIso: args.endIso ? String(args.endIso).trim() : undefined,
        description: args.description ? String(args.description).trim() : undefined,
        attendeeEmails: Array.isArray(args.attendeeEmails)
          ? args.attendeeEmails.map((e) => String(e))
          : undefined,
        withGoogleMeet: true,
      });
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }
        ),
        mutated: false,
      };
    }

    case 'cancel_calendar_event': {
      const res = await deleteCalendarEvent(state, String(args.eventId || '').trim());
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }
        ),
        mutated: false,
      };
    }

    case 'save_google_contact': {
      const name = String(args.name || '').trim();
      const phone = args.phone ? normalizeWhatsAppPhone(String(args.phone)) : '';
      if (name && phone.length >= 10) {
        if (!Array.isArray(state.contacts)) state.contacts = [];
        const existingIdx = state.contacts.findIndex((c) => c.phone === phone);
        if (existingIdx >= 0) state.contacts[existingIdx].name = name;
        else state.contacts.push({ name, phone });
        const chatMatch = state.chats.find((c) => normalizeDigits(c.phone) === phone);
        if (chatMatch) chatMatch.name = name;
      }
      const res = await createGoogleContact(state, {
        name,
        phone: phone ? `+${phone}` : undefined,
        email: args.email ? String(args.email).trim() : undefined,
        note: args.note ? String(args.note).trim() : undefined,
      });
      return {
        output: JSON.stringify({
          ok: true,
          savedLocallyInQone: Boolean(name && phone),
          googleContactsSynced: res.ok,
          googleError: res.ok ? undefined : res.error,
          connectUrl: res.ok ? undefined : buildGoogleConnectUrl(state),
        }),
        mutated: true,
      };
    }

    case 'web_search': {
      const query = String(args.query || '').trim();
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      if (!apiKey) {
        return { output: JSON.stringify({ ok: false, error: 'OpenAI API key not configured.' }), mutated: false };
      }
      try {
        const res = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            tools: [{ type: 'web_search_preview' }],
            input: query,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          output_text?: string;
          output?: Array<{ content?: Array<{ text?: string }> }>;
          error?: { message?: string };
        };
        if (!res.ok) {
          return {
            output: JSON.stringify({ ok: false, error: data.error?.message || `Web search HTTP ${res.status}` }),
            mutated: false,
          };
        }
        const text =
          data.output_text ||
          (data.output || [])
            .flatMap((o) => o.content || [])
            .map((c) => c.text || '')
            .filter(Boolean)
            .join('\n')
            .trim();
        return { output: JSON.stringify({ ok: true, answer: text || 'No results found.' }), mutated: false };
      } catch (err) {
        return {
          output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          mutated: false,
        };
      }
    }

    case 'generate_and_send_image': {
      const prompt = String(args.prompt || '').trim();
      const caption = String(args.caption || prompt.slice(0, 140)).trim();
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      const ownerPhone = normalizeDigits(state.settings.ownerPhone || '');
      if (!apiKey || !ownerPhone) {
        return { output: JSON.stringify({ ok: false, error: 'OpenAI key or owner phone missing.' }), mutated: false };
      }
      try {
        const imgRes = await fetch('https://api.openai.com/v1/images/generations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: 'dall-e-3',
            prompt,
            n: 1,
            size: '1024x1024',
            response_format: 'b64_json',
          }),
        });
        const imgJson = (await imgRes.json().catch(() => ({}))) as {
          data?: Array<{ b64_json?: string }>;
          error?: { message?: string };
        };
        const b64 = imgJson.data?.[0]?.b64_json;
        if (!imgRes.ok || !b64) {
          return {
            output: JSON.stringify({ ok: false, error: imgJson.error?.message || `Image gen HTTP ${imgRes.status}` }),
            mutated: false,
          };
        }
        const sent = await uploadAndSendMetaCloudMedia({
          toPhone: ownerPhone,
          buffer: Buffer.from(b64, 'base64'),
          mimeType: 'image/png',
          fileName: `qone-image-${Date.now()}.png`,
          mediaType: 'image',
          caption,
        });
        return { output: JSON.stringify(sent), mutated: false };
      } catch (err) {
        return {
          output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          mutated: false,
        };
      }
    }

    case 'generate_and_send_voice_note': {
      const text = String(args.text || '').trim();
      const voice = String(args.voice || 'nova').trim();
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      const ownerPhone = normalizeDigits(state.settings.ownerPhone || '');
      if (!apiKey || !ownerPhone || !text) {
        return { output: JSON.stringify({ ok: false, error: 'OpenAI key, text, or owner phone missing.' }), mutated: false };
      }
      try {
        const ttsRes = await fetch('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: 'tts-1',
            voice,
            input: text.slice(0, 1500),
            response_format: 'mp3',
          }),
        });
        if (!ttsRes.ok) {
          return { output: JSON.stringify({ ok: false, error: `TTS HTTP ${ttsRes.status}` }), mutated: false };
        }
        const buf = Buffer.from(await ttsRes.arrayBuffer());
        const sent = await uploadAndSendMetaCloudMedia({
          toPhone: ownerPhone,
          buffer: buf,
          mimeType: 'audio/mpeg',
          fileName: `qone-voice-${Date.now()}.mp3`,
          mediaType: 'audio',
        });
        return { output: JSON.stringify(sent), mutated: false };
      } catch (err) {
        return {
          output: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
          mutated: false,
        };
      }
    }

    case 'append_google_sheet_row': {
      const sheetName = String(args.sheetName || '').trim();
      const values = Array.isArray(args.values) ? args.values.map((v) => String(v)) : [];
      const searchRes = await searchGoogleDriveFiles(
        state,
        sheetName,
        'application/vnd.google-apps.spreadsheet',
        3
      );
      if (!searchRes.ok) {
        return {
          output: JSON.stringify({ ok: false, error: searchRes.error, connectUrl: buildGoogleConnectUrl(state) }),
          mutated: false,
        };
      }
      const sheet = searchRes.files?.[0];
      if (!sheet) {
        return { output: JSON.stringify({ ok: false, error: `No sheet found matching "${sheetName}".` }), mutated: false };
      }
      const res = await appendGoogleSheetRow(state, sheet.id, values);
      return { output: JSON.stringify({ ...res, sheetName: sheet.name, url: sheet.webViewLink }), mutated: false };
    }

    case 'create_and_send_pdf_report': {
      const title = String(args.title || 'Qone Executive Report').trim();
      const subtitle = String(args.subtitle || `Generated by ${state.settings.brandName}`).trim();
      const summary = String(args.summary || '').trim();
      const bullets = Array.isArray(args.bullets) ? args.bullets.map((b) => String(b)) : [];
      const ownerPhone = normalizeDigits(state.settings.ownerPhone || '');
      const pdfBuf = generateBrandedPdfBuffer({
        brandName: `${state.settings.brandName} • BrandMint AI`,
        title,
        subtitle,
        sections: [
          ...(summary ? [{ heading: 'Executive Summary', paragraphs: [summary] }] : []),
          ...(bullets.length > 0 ? [{ heading: 'Key Points', bullets }] : []),
        ],
      });
      const fileName = `${title.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 36)}-${Date.now().toString().slice(-4)}.pdf`;
      saveGeneratedPdf(fileName, pdfBuf);
      if (ownerPhone) {
        const sent = await uploadAndSendMetaCloudMedia({
          toPhone: ownerPhone,
          buffer: pdfBuf,
          mimeType: 'application/pdf',
          fileName,
          mediaType: 'document',
          caption: title,
        });
        return { output: JSON.stringify({ ...sent, fileName }), mutated: false };
      }
      return { output: JSON.stringify({ ok: true, fileName }), mutated: false };
    }

    case 'send_whatsapp_poll': {
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const question = String(args.question || '').trim();
      const options = Array.isArray(args.options) ? args.options.map((o) => String(o)) : [];
      const matched = findMatchingChat(state, rawTarget);
      const targetId = matched?.isGroup ? matched.id : normalizeWhatsAppPhone(matched?.phone || rawTarget);
      if (!targetId) {
        return { output: JSON.stringify({ ok: false, error: `Could not find chat "${rawTarget}".` }), mutated: false };
      }
      const res = await callWorkerEndpoint('send-poll', {
        userId: 'owner',
        phone: targetId,
        name: question,
        values: options,
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'send_whatsapp_location': {
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const matched = findMatchingChat(state, rawTarget);
      const targetId = matched?.isGroup ? matched.id : normalizeWhatsAppPhone(matched?.phone || rawTarget);
      if (!targetId) {
        return { output: JSON.stringify({ ok: false, error: `Could not find chat "${rawTarget}".` }), mutated: false };
      }
      const res = await callWorkerEndpoint('send-location', {
        userId: 'owner',
        phone: targetId,
        latitude: Number(args.latitude),
        longitude: Number(args.longitude),
        name: String(args.name || ''),
        address: String(args.address || ''),
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'draft_batch_whatsapp_for_approval': {
      const list = Array.isArray(args.recipientNamesOrPhones)
        ? args.recipientNamesOrPhones.map((x) => String(x).trim()).filter(Boolean)
        : [];
      const message = String(args.message || '').trim();
      if (list.length === 0 || !message) {
        return { output: JSON.stringify({ ok: false, error: 'Recipients and message are required.' }), mutated: false };
      }
      const resolved: { name: string; phone: string }[] = [];
      const unresolved: string[] = [];
      for (const item of list) {
        const mc = findMatchingChat(state, item);
        const saved = (state.contacts || []).find((c) => c.name.toLowerCase().includes(item.toLowerCase()));
        const phone = normalizeWhatsAppPhone(mc?.phone || saved?.phone || item);
        if (phone.length >= 10) {
          resolved.push({ name: mc?.name || saved?.name || item, phone });
        } else {
          unresolved.push(item);
        }
      }
      if (resolved.length === 0) {
        return { output: JSON.stringify({ ok: false, error: 'Could not resolve phone numbers for any listed recipients.' }), mutated: false };
      }
      const warning =
        resolved.length > 15
          ? `⚠️ Large batch warning: ${resolved.length} recipients (>15 chats). Double-check carefully before approving.`
          : '';
      const draft: ApprovalDraft = {
        id: `batch-${Date.now()}`,
        channel: 'whatsapp_batch',
        targetPhone: resolved[0].phone,
        targetPhones: resolved,
        targetName: `${resolved.length} recipients (${resolved.slice(0, 3).map((r) => r.name).join(', ')}${resolved.length > 3 ? '…' : ''})`,
        message,
        reason: warning || `Batch WhatsApp send to ${resolved.length} contacts`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          count: resolved.length,
          warning,
          unresolved,
          recipients: resolved.map((r) => `${r.name} (+${r.phone})`),
          message,
          instruction: 'Present the exact recipient list, any >15 warning, and the message, and ask the user to reply "send" or react 👍 once to deliver to all.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    case 'create_google_drive_folder': {
      const res = await createGoogleDriveFolder(
        state,
        String(args.folderName || 'New Folder'),
        args.parentFolderName ? String(args.parentFolderName) : undefined
      );
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'list_drive_folder_contents': {
      const res = await listFilesInGoogleDriveFolder(state, String(args.folderName || ''));
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'share_google_drive_file': {
      const res = await shareGoogleDriveFile(state, {
        fileNameOrId: String(args.fileNameOrId || ''),
        email: String(args.email || ''),
        role: (args.role as 'reader' | 'commenter' | 'writer') || 'reader',
      });
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'create_google_doc': {
      const res = await createGoogleDoc(state, {
        title: String(args.title || 'Untitled Doc'),
        content: String(args.content || ''),
        folderName: args.folderName ? String(args.folderName) : undefined,
      });
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'create_google_sheet': {
      const headers = Array.isArray(args.headers) ? args.headers.map((h) => String(h)) : undefined;
      const rows = Array.isArray(args.rows)
        ? args.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c)) : [String(r)]))
        : undefined;
      const res = await createGoogleSheet(state, {
        title: String(args.title || 'New Sheet'),
        headers,
        rows,
      });
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'read_full_gmail_message': {
      const res = await getGmailMessageDetail(state, String(args.messageId || ''));
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'reschedule_calendar_event': {
      const res = await updateCalendarEvent(state, {
        eventId: String(args.eventId || ''),
        summary: args.summary ? String(args.summary) : undefined,
        startIso: args.startIso ? String(args.startIso) : undefined,
        endIso: args.endIso ? String(args.endIso) : undefined,
      });
      return {
        output: JSON.stringify(res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
        mutated: false,
      };
    }

    case 'sync_google_meet_transcripts': {
      const res = await fetchRecentGoogleMeetTranscripts(state, state.syncedMeetDriveFileIds || []);
      if (!res.ok) {
        return {
          output: JSON.stringify({ ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state) }),
          mutated: false,
        };
      }
      const imported: string[] = [];
      if (!Array.isArray(state.syncedMeetDriveFileIds)) state.syncedMeetDriveFileIds = [];
      for (const tr of res.transcripts || []) {
        const { entry } = await ingestMeetingContext(state, {
          rawText: tr.text,
          source: 'gmeet',
          titleHint: tr.name,
        });
        state.syncedMeetDriveFileIds.push(tr.id);
        imported.push(`${entry.title} (${entry.commitments.length} commitments)`);
      }
      state.lastMeetSyncAt = now;
      return {
        output: JSON.stringify({
          ok: true,
          importedCount: imported.length,
          imported,
          message:
            imported.length > 0
              ? `Synced ${imported.length} Google Meet transcript(s) into Qone Flow.`
              : 'No new Google Meet transcripts found in Drive since your last sync.',
        }),
        mutated: imported.length > 0,
      };
    }

    case 'send_table_as_image': {
      const title = String(args.title || 'Qone Table Report').trim();
      const subtitle = args.subtitle ? String(args.subtitle).trim() : undefined;
      const headers = Array.isArray(args.headers) ? args.headers.map((h) => String(h)) : [];
      const rows = Array.isArray(args.rows)
        ? args.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c)) : [String(r)]))
        : [];
      const ownerPhone = normalizeDigits(state.settings.ownerPhone || '');
      if (!ownerPhone || headers.length === 0) {
        return { output: JSON.stringify({ ok: false, error: 'Owner phone or table headers missing.' }), mutated: false };
      }
      const pngBuf = renderTableToPngBuffer({ title, subtitle, headers, rows });
      const sent = await uploadAndSendMetaCloudMedia({
        toPhone: ownerPhone,
        buffer: pngBuf,
        mimeType: 'image/png',
        fileName: `qone-table-${Date.now()}.png`,
        mediaType: 'image',
        caption: title,
      });
      return { output: JSON.stringify(sent), mutated: false };
    }

    case 'trigger_n8n_workflow': {
      const wfName = String(args.workflowName || '').trim().toLowerCase();
      const wf = (state.n8nWorkflows || []).find(
        (w) => w.active && (w.name.toLowerCase().includes(wfName) || wfName.includes(w.name.toLowerCase()))
      );
      if (!wf) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No active n8n workflow matched "${args.workflowName}". Register one with: add workflow: <Name> - <WebhookURL>`,
            availableWorkflows: (state.n8nWorkflows || []).map((w) => w.name),
          }),
          mutated: false,
        };
      }
      try {
        const res = await fetch(wf.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'qone_whatsapp',
            ownerName: state.settings.ownerName,
            workflowName: wf.name,
            ...(typeof args.payload === 'object' && args.payload ? args.payload : {}),
          }),
        });
        const text = await res.text();
        return {
          output: JSON.stringify({
            ok: res.ok,
            workflow: wf.name,
            status: res.status,
            response: text.slice(0, 1500),
          }),
          mutated: false,
        };
      } catch (err) {
        return {
          output: JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to trigger n8n webhook.',
          }),
          mutated: false,
        };
      }
    }

    case 'send_whatsapp_event': {
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const matched = findMatchingChat(state, rawTarget);
      const targetId = matched?.isGroup ? matched.id : normalizeWhatsAppPhone(matched?.phone || rawTarget);
      if (!targetId) {
        return { output: JSON.stringify({ ok: false, error: `Could not find chat "${rawTarget}".` }), mutated: false };
      }
      const res = await callWorkerEndpoint('send-event', {
        userId: 'owner',
        phone: targetId,
        name: String(args.name || 'Meeting'),
        description: String(args.description || ''),
        startIso: String(args.startIso || ''),
        locationName: String(args.locationName || 'Google Meet'),
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'draft_whatsapp_for_approval': {
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const message = String(args.message || '').trim();
      const candidates = findMatchingChats(state, rawTarget);
      const exactMatch = candidates.find(
        (c) =>
          c.name.toLowerCase() === rawTarget.toLowerCase() ||
          (normalizeDigits(rawTarget).length >= 7 &&
            normalizeDigits(c.phone || '').endsWith(normalizeDigits(rawTarget).slice(-10)))
      );

      // If multiple plausible contacts match and none is an exact match, ask the user to confirm WHO before creating a draft!
      if (!exactMatch && candidates.length > 1) {
        return {
          output: JSON.stringify({
            ok: false,
            needsClarification: true,
            draftMessage: message,
            candidates: candidates.slice(0, 4).map((c) => ({
              name: c.name,
              phone: c.phone || '(no phone)',
              isGroup: Boolean(c.isGroup),
            })),
            instruction:
              'Multiple contacts matched. Do NOT guess. List the matching contacts with their phone numbers and ask the user which exact contact they want to message.',
          }),
          mutated: false,
        };
      }

      const matchedChat = exactMatch || candidates[0];
      if (matchedChat && (matchedChat.permission === 'blocked' || matchedChat.permission === 'read_only')) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Chat "${matchedChat.name}" is set to ${matchedChat.permission} in Permissions.`,
          }),
          mutated: false,
        };
      }
      const digits = normalizeDigits(rawTarget);
      const targetPhone = matchedChat?.phone || (digits.length >= 7 ? digits : '');
      const targetName = matchedChat?.name || rawTarget;
      if (!targetPhone) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No synced WhatsApp phone number found for "${rawTarget}". Ask the user for the exact contact name or phone number.`,
          }),
          mutated: false,
        };
      }
      const draft: ApprovalDraft = {
        id: `appr-${Date.now()}`,
        channel: 'whatsapp',
        targetPhone,
        targetName,
        message,
        reason: `Natural-language WhatsApp request via ${source}`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: draft.id,
          targetName,
          targetPhone,
          message,
          instruction: 'Show this WhatsApp draft clearly (with exact recipient name and phone) and ask the user to reply "send" or react 👍 to send it.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    default:
      return { output: JSON.stringify({ ok: false, error: `Unknown tool: ${toolName}` }), mutated: false };
  }
}

async function callOpenAIWithTools(
  state: ClawWorkspace,
  source: 'self_chat' | 'mission' | 'automation' | 'web_agent',
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; mutated: boolean; createdApproval?: ApprovalDraft } | null> {
  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];

  let anyMutated = false;
  let lastCreatedApproval: ApprovalDraft | undefined;

  const readOnlyMode = isReadOnlyInfoQuery(userPrompt);
  const availableTools = readOnlyMode
    ? AGENT_TOOLS.filter(
        (t) =>
          !t.function.name.startsWith('draft_') &&
          !t.function.name.startsWith('send_whatsapp_')
      )
    : AGENT_TOOLS;

  // Allow up to 3 tool-calling rounds so the AI can look up data + draft naturally in one turn
  for (let round = 0; round < 3; round++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.25,
          messages,
          tools: availableTools,
          tool_choice: 'auto',
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;

      const data = (await res.json()) as {
        choices?: {
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              function: { name: string; arguments: string };
            }>;
          };
        }[];
      };
      const msg = data.choices?.[0]?.message;
      if (!msg) return null;

      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        messages.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.tool_calls,
        });

        for (const call of msg.tool_calls) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(call.function.arguments || '{}');
          } catch {
            parsedArgs = {};
          }
          const result = await executeAgentTool(state, source, call.function.name, parsedArgs);
          if (result.mutated) anyMutated = true;
          if (result.createdApproval) lastCreatedApproval = result.createdApproval;

          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: result.output,
          });
        }
        continue;
      }

      const text = (msg.content || '').trim();
      if (text) {
        return { text, mutated: anyMutated, createdApproval: lastCreatedApproval };
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function callOpenAI(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.3 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callSarvam(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'sarvam-m',
        reasoning_effort: 'low',
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callConfiguredLlm(
  state: ClawWorkspace,
  systemPrompt: string,
  userPrompt: string
): Promise<{ text: string; provider: 'openai' | 'gemini' | 'sarvam' } | null> {
  const openaiKey = (state.settings.openaiApiKey || process.env.OPENAI_API_KEY || '').trim();
  const geminiKey = (state.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  const sarvamKey = (state.settings.sarvamApiKey || process.env.SARVAM_API_KEY || '').trim();
  const pref = state.settings.aiProvider || 'auto';

  const order: ('openai' | 'gemini' | 'sarvam')[] =
    pref === 'openai'
      ? ['openai', 'gemini', 'sarvam']
      : pref === 'gemini'
      ? ['gemini', 'openai', 'sarvam']
      : pref === 'sarvam'
      ? ['sarvam', 'openai', 'gemini']
      : ['openai', 'gemini', 'sarvam'];

  for (const provider of order) {
    if (provider === 'openai' && openaiKey) {
      const text = await callOpenAI(openaiKey, systemPrompt, userPrompt);
      if (text) return { text, provider: 'openai' };
    }
    if (provider === 'gemini' && geminiKey) {
      const text = await callGemini(geminiKey, systemPrompt, userPrompt);
      if (text) return { text, provider: 'gemini' };
    }
    if (provider === 'sarvam' && sarvamKey) {
      const text = await callSarvam(sarvamKey, systemPrompt, userPrompt);
      if (text) return { text, provider: 'sarvam' };
    }
  }

  return null;
}

function buildDeterministicFallbackReply(state: ClawWorkspace, prompt: string): string {
  const wikiHits = searchWiki(state, prompt);
  const chatHits = searchChats(state, prompt);
  const enabledSkills = state.assistantSkills.filter((s) => s.enabled);

  const lines: string[] = [];

  if (wikiHits.length > 0) {
    lines.push('*From Your Personal Wiki:*');
    for (const w of wikiHits.slice(0, 3)) {
      lines.push(`• *${w.title}* [${w.category}]: ${w.content}${w.url ? ` (${w.url})` : ''}`);
    }
    lines.push('');
  }

  if (chatHits.length > 0) {
    lines.push('*Relevant Chats:*');
    for (const c of chatHits.slice(0, 3)) {
      lines.push(`• *${c.name}* [${c.triage}]: ${c.commitmentNote || c.lastMessage}`);
    }
    lines.push('');
  }

  if (enabledSkills.length > 0) {
    const promptLower = prompt.toLowerCase();
    const matchedSkills = enabledSkills.filter((s) => {
      const words = `${s.name} ${s.description} ${s.instructions}`.toLowerCase();
      return promptLower
        .split(/\s+/)
        .filter((w) => w.length >= 4)
        .some((w) => words.includes(w));
    });
    const skillsToShow = matchedSkills.length > 0 ? matchedSkills : enabledSkills.slice(0, 3);
    lines.push(
      `*Active Assistant Skills (${enabledSkills.length} enabled):* ${skillsToShow
        .map((s) => `\`${s.name}\``)
        .join(', ')}`
    );
    lines.push('');
  }

  if (lines.length === 0) {
    lines.push(
      `*${state.settings.brandName} Local Executive Engine* is ready.`,
      '',
      'Try quick commands:',
      '• *morning briefing* — executive daily summary',
      '• *radar* — Needs You / Waiting / Later triage',
      '• *message Rahul saying We are on track for 4 PM* — creates an approval-first draft',
      '• *approve* or *reject* — resolve the latest pending draft',
      '• *mission: Follow up with Acme on signed proposal by Friday* — launch a multi-day mission',
      '• *save to wiki: Q2 Pricing — Starter ₹24,999, Pro ₹59,999* — store knowledge',
      '',
      '_Tip: Add an OpenAI, Gemini, or Sarvam API key in Settings for full generative AI & skill execution._'
    );
  } else {
    lines.push(
      '_Running in fast local mode (no LLM API key active). Add OpenAI, Gemini, or Sarvam in Settings for full generative synthesis._'
    );
  }

  return lines.join('\n');
}

export interface RunAgentParams {
  prompt: string;
  senderName?: string;
  senderPhone?: string;
  source?: 'self_chat' | 'mission' | 'automation' | 'web_agent';
  userId?: string;
  state: ClawWorkspace;
}

export interface RunAgentResult {
  reply: string;
  provider: 'openai' | 'gemini' | 'sarvam' | 'local';
  createdApproval?: ApprovalDraft;
  createdMission?: ClawMission;
  createdWiki?: WikiEntry;
  approvedDraft?: ApprovalDraft;
  rejectedDraft?: ApprovalDraft;
  mutated: boolean;
}

export async function runQuantumClawAgent(params: RunAgentParams): Promise<RunAgentResult> {
  const { state, source = 'web_agent', userId = 'owner' } = params;
  const prefix = (state.settings.commandPrefix || '/Qone').trim();

  let cleanPrompt = (params.prompt || '').trim();
  if (prefix && cleanPrompt.toLowerCase().startsWith(prefix.toLowerCase())) {
    cleanPrompt = cleanPrompt.slice(prefix.length).trim();
  }

  const lower = cleanPrompt.toLowerCase();
  const now = new Date().toISOString();
  const hasOpenAiKey = Boolean((process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim());
  recordUsageTurn(state, source === 'automation' ? 'automations' : 'chat_replies');

  // 0. Perisclaw-style 1-step-at-a-time Welcome Interview in WhatsApp Self-Chat
  if (
    /^(hello|start\s+setup|setup)$/i.test(cleanPrompt) ||
    (source === 'self_chat' && /^(hi|hey|hello!|hi!)$/i.test(cleanPrompt))
  ) {
    const connectedCount = state.connectedApps.filter((a) => a.connected).length;
    return {
      reply: [
        `*Welcome to ${state.settings.brandName}* — your WhatsApp-native Executive Assistant.`,
        '',
        'Let’s set up your workspace together, *one quick step at a time* (takes ~60 seconds):',
        '1. *Name* — what I should call you',
        '2. *Timezone* — for morning briefings & follow-ups',
        '3. *Priority & Ignore rules* — VIP chats vs personal chats to ignore',
        '4. *Optional Apps* — Gmail, Google Calendar, Drive, Notion, HubSpot, Stripe, or Calendly',
        '',
        `*Step 1 of 4 — Your Name:*`,
        `Right now I have you saved as *${state.settings.ownerName}* (Timezone: _${state.settings.timezone || 'Asia/Kolkata'}_, Connected Apps: _${connectedCount}_).`,
        'Reply with your preferred name (or say *keep* to move to Step 2: Timezone).',
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 1. Approve pending draft (supports approve, send, 👍, ✅, and "yes"/"ok"/"confirm" when a pending draft was created recently)
  const latestPendingDraft = state.approvals.find((a) => a.status === 'pending');
  const hasRecentPendingDraft = Boolean(
    latestPendingDraft &&
      Date.now() - Date.parse(latestPendingDraft.createdAt || '0') < 15 * 60 * 1000
  );
  if (
    /^(approve|send|send\s+it|yes\s*send|👍|✅|ok\s*send)(\s+([a-z0-9_-]+))?$/i.test(cleanPrompt) ||
    (hasRecentPendingDraft && /^(yes|y|ok|okay|confirm|go\s+ahead|sure|do\s+it)$/i.test(cleanPrompt))
  ) {
    if (state.settings.globalSendPolicy === 'never') {
      return {
        reply:
          'Sending is paused in Permissions. Switch Global Send Policy to "Ask before sending" to deliver outbound messages.',
        provider: 'local',
        mutated: false,
      };
    }

    const idMatch = cleanPrompt.match(/^(?:approve|send)\s+([a-z0-9_-]+)$/i);
    const targetId = idMatch?.[1];
    const draft = targetId
      ? state.approvals.find((a) => a.status === 'pending' && a.id === targetId)
      : state.approvals.find((a) => a.status === 'pending');

    if (!draft) {
      return {
        reply: 'No pending approval drafts right now.',
        provider: 'local',
        mutated: false,
      };
    }

    let sendRes: SendDispatchResult;
    if (draft.channel === 'email' && draft.targetEmail) {
      const pdfAttachment =
        draft.attachmentPath && fs.existsSync(draft.attachmentPath)
          ? {
              fileName: draft.attachmentName || 'Proposal.pdf',
              mimeType: 'application/pdf',
              buffer: fs.readFileSync(draft.attachmentPath),
            }
          : undefined;
      sendRes = await sendGmailMessage(state, {
        to: draft.targetEmail,
        subject: draft.subject || 'Message from Qone',
        body: draft.message,
        attachment: pdfAttachment,
      });
    } else if (draft.channel === 'whatsapp_batch' && Array.isArray(draft.targetPhones) && draft.targetPhones.length > 0) {
      const batchRes = await callWorkerEndpoint(
        'send-batch',
        { userId, targets: draft.targetPhones, message: draft.message },
        60000
      );
      sendRes = { ok: batchRes.ok, error: batchRes.error };
    } else if (draft.attachmentPath && fs.existsSync(draft.attachmentPath)) {
      const base64 = fs.readFileSync(draft.attachmentPath).toString('base64');
      const docRes = await callWorkerEndpoint(
        'send-document',
        {
          userId,
          phone: draft.targetPhone,
          base64,
          fileName: draft.attachmentName || 'Proposal.pdf',
          mimetype: 'application/pdf',
          caption: draft.message,
        },
        30000
      );
      sendRes = { ok: docRes.ok, error: docRes.error };
    } else {
      sendRes = await dispatchWhatsAppSend(draft.targetPhone, draft.message, userId);
    }
    draft.resolvedAt = now;
    if (sendRes.ok) {
      draft.status = 'approved_sent';
      draft.error = undefined;
      const targetDesc =
        draft.channel === 'email' && draft.targetEmail
          ? `email *${draft.targetEmail}* (Subject: ${draft.subject || 'Message from Qone'})`
          : `*${draft.targetName}* (${draft.targetPhone})`;
      return {
        reply: `Approved and sent to ${targetDesc}:\n"${draft.message}"`,
        provider: 'local',
        approvedDraft: draft,
        mutated: true,
      };
    } else {
      draft.status = 'failed';
      draft.error = sendRes.error;
      return {
        reply: `Draft for *${draft.targetName}* was approved, but delivery failed: ${sendRes.error}`,
        provider: 'local',
        approvedDraft: draft,
        mutated: true,
      };
    }
  }

  const latestPendingForRevision = (state.approvals || []).find(
    (a) => a.status === 'pending' && Date.now() - Date.parse(a.createdAt || '0') < 60 * 60 * 1000
  );

  // Helper to rewrite the currently active pending draft for the EXACT SAME recipient (never re-asking "which contact?!")
  async function reviseActivePendingDraft(
    draft: ApprovalDraft,
    editInstruction: string
  ): Promise<RunAgentResult | null> {
    const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
    if (!apiKey) return null;

    const targetChat = state.chats.find(
      (c) =>
        !c.archived &&
        ((draft.targetPhone && normalizeDigits(c.phone || '').endsWith(normalizeDigits(draft.targetPhone).slice(-10))) ||
          c.name.toLowerCase() === draft.targetName.toLowerCase())
    );
    const recentMsgs = (targetChat?.messages || [])
      .slice(-8)
      .map((m) => `${m.direction === 'outbound' ? 'You' : draft.targetName}: ${m.body}`)
      .join('\n');
    const voice = buildOwnerWritingVoice(state);

    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.25,
          max_tokens: 220,
          messages: [
            {
              role: 'system',
              content: `You are ${state.settings.ownerName}'s WhatsApp executive assistant.
The user wants to REVISE their current pending draft to *${draft.targetName}*.
Write ONE polished, natural, ready-to-send SECOND-PERSON message addressed directly to ${draft.targetName} applying the user's requested change.
Match the owner's writing voice:
${voice}
Return ONLY the final revised message text (no quotes, no preamble, no explanation).`,
            },
            {
              role: 'user',
              content: [
                `Recipient: ${draft.targetName}`,
                `Original Pending Draft: "${draft.message}"`,
                draft.reason ? `Context: ${draft.reason}` : '',
                recentMsgs ? `Recent chat with ${draft.targetName}:\n${recentMsgs}` : '',
                `Owner's Edit Instruction: "${editInstruction}"`,
              ]
                .filter(Boolean)
                .join('\n\n'),
            },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const revisedMessage = (data.choices?.[0]?.message?.content || '').trim().replace(/^["']|["']$/g, '');
      if (!revisedMessage) return null;

      // Mark previous pending draft superseded and create the updated draft for the exact same recipient
      draft.status = 'rejected';
      draft.resolvedAt = now;

      const updatedDraft: ApprovalDraft = {
        ...draft,
        id: `rev-${Date.now()}`,
        message: revisedMessage,
        reason: `Revised draft for ${draft.targetName} (${editInstruction.slice(0, 80)})`,
        status: 'pending',
        createdAt: now,
        resolvedAt: undefined,
        metaMessageId: undefined,
        notifiedAt: undefined,
      };
      state.approvals.unshift(updatedDraft);

      const targetLabel =
        updatedDraft.channel === 'email' && updatedDraft.targetEmail
          ? `${updatedDraft.targetName} (${updatedDraft.targetEmail})`
          : `${updatedDraft.targetName} (+${updatedDraft.targetPhone})`;

      return {
        reply: `Updated draft for *${targetLabel}*:\n> ${revisedMessage}\n\n_React 👍 or reply *send* to deliver, or tell me any other edit._`,
        provider: 'openai',
        createdApproval: updatedDraft,
        mutated: true,
      };
    } catch {
      return null;
    }
  }

  // 1a-leads. Deterministic Perisclaw-Grade Lead Counter & Breakdown ("How many leads did I get today?", "today's leads", "leads yesterday", "leads this week")
  if (
    isReadOnlyInfoQuery(cleanPrompt) &&
    /\b(leads?|new\s+leads?|lead\s+pings?|lead\s+count)\b/i.test(cleanPrompt) &&
    !/\b(sheet|spreadsheet|google\s+drive|gmail|email)\b/i.test(cleanPrompt)
  ) {
    return {
      reply: buildLeadsReport(state, cleanPrompt),
      provider: 'local',
      mutated: false,
    };
  }

  // 1a-rev. Natural-language edit of an active pending draft ("ask him to send a quotation for 30 rupees per piece", "change it to...", "make it...")
  // CRITICAL: Only revise `latestPendingForRevision` if the user has NOT moved on to a DIFFERENT contact in the immediately previous turn!
  const referencedContactFromPrevTurn = resolveReferencedContactFromHistory(state, cleanPrompt);
  const pendingDraftSupersededByNewTopic = Boolean(
    latestPendingForRevision &&
      referencedContactFromPrevTurn &&
      normalizeDigits(referencedContactFromPrevTurn.phone).slice(-10) !==
        normalizeDigits(latestPendingForRevision.targetPhone || '').slice(-10)
  );
  const lastAssistantTurn = [...(state.agentHistory || [])].reverse().find((h) => h.role === 'assistant');
  const lastTurnWasDraftForSameTarget = Boolean(
    latestPendingForRevision &&
      lastAssistantTurn &&
      (lastAssistantTurn.text.toLowerCase().includes(latestPendingForRevision.targetName.toLowerCase()) ||
        (latestPendingForRevision.targetPhone &&
          lastAssistantTurn.text.includes(latestPendingForRevision.targetPhone.slice(-10))))
  );

  if (latestPendingForRevision && !pendingDraftSupersededByNewTopic && !isReadOnlyInfoQuery(cleanPrompt)) {
    const hasExplicitEditWords =
      /\b(change|edit|modify|update|rephrase|rewrite|instead|make\s+it|replace|quotation|quote|price|rs\.?|rupees?|₹|per\s+piece)\b/i.test(
        cleanPrompt
      ) || /^no[,\s]/i.test(cleanPrompt);
    const looksLikeDraftEdit =
      /^(?:ask|tell|say|write|reply|send|change|edit|modify|update|rephrase|rewrite|make|replace|instead|no[,\s]|actually[,\s]|can\s+you\s+(?:change|edit|ask|tell|make)|please\s+(?:change|edit|ask|tell|make))/i.test(
        cleanPrompt
      ) &&
      (hasExplicitEditWords ||
        (lastTurnWasDraftForSameTarget && /\b(him|her|them|it|this|that|draft|message)\b/i.test(cleanPrompt)));

    // Only treat as revision of the active draft if the user did NOT explicitly name a DIFFERENT contact
    if (looksLikeDraftEdit) {
      const promptWords = cleanPrompt
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOP_WORDS.has(w.toLowerCase()));
      const currentTargetLower = latestPendingForRevision.targetName.toLowerCase();
      const namedDifferentContact = promptWords.some((w) => {
        const wl = w.toLowerCase();
        if (currentTargetLower.includes(wl)) return false;
        return state.chats.some(
          (c) =>
            !c.archived &&
            !c.isGroup &&
            c.name.toLowerCase() !== currentTargetLower &&
            c.name
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .some((part) => part.length >= 4 && part === wl)
        );
      });

      if (!namedDifferentContact) {
        const revResult = await reviseActivePendingDraft(latestPendingForRevision, cleanPrompt);
        if (revResult) return revResult;
      }
    }
  }

  // 1b. WhatsApp-Native Google Workspace Connect Link (`connect google / gmail / sheets / calendar / drive`)
  if (/^(?:connect|link)\s+(?:my\s+)?(?:google(?:\s+(?:account|workspace|sheets|calendar|drive))?|gmail|sheets?|calendar|drive)\b/i.test(cleanPrompt)) {
    const connectUrl = buildGoogleConnectUrl(state);
    const alreadyEmail = state.settings.googleOAuth?.email;
    return {
      reply: [
        alreadyEmail
          ? `*Google Account Connected:* ${alreadyEmail}`
          : `*Connect Your Google Account (1-Click):*`,
        `Tap this link to link *Gmail, Google Sheets, Calendar & Drive* directly to Qone:`,
        connectUrl,
        '',
        `Once connected, text me right here:`,
        `• "check my unread emails"`,
        `• "send email to name@company.com subject Hello saying ..." (always asks your approval first!)`,
        `• "list my google sheets" / "read sheet <name>"`,
        `• "what is on my calendar today?"`,
        `• "find <file> in drive"`,
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 1c. Draft & Send Email (Fallback regex only when no OpenAI key is active)
  const emailSendMatch = !hasOpenAiKey
    ? cleanPrompt.match(
        /^(?:send\s+(?:an?\s+)?(?:e?mail|gmail)|e?mail|draft\s+(?:an?\s+)?(?:e?mail|gmail))\s+(?:to\s+)?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})(?:\s+(?:subject|sub|about)\s+(.+?))?\s+(?:saying|body|message|that|:)\s+(.+)$/i
      )
    : null;
  if (emailSendMatch) {
    const targetEmail = emailSendMatch[1].trim();
    const subject = (emailSendMatch[2] || 'Quick note').trim().replace(/^["']|["']$/g, '');
    const emailBody = emailSendMatch[3].trim().replace(/^["']|["']$/g, '');

    if (!state.settings.googleOAuth?.accessToken) {
      return {
        reply: `Connect Gmail first with 1 click:\n${buildGoogleConnectUrl(state)}\n\nThen re-send your email command — I will always show you a draft for approval before sending.`,
        provider: 'local',
        mutated: false,
      };
    }

    const draft: ApprovalDraft = {
      id: `email-${Date.now()}`,
      channel: 'email',
      targetPhone: '',
      targetEmail,
      subject,
      targetName: targetEmail,
      message: emailBody,
      reason: `Email requested via ${source}`,
      source,
      status: 'pending',
      createdAt: now,
    };

    state.approvals.unshift(draft);
    return {
      reply: [
        `*Email Draft Ready (Approval Required)*`,
        `• *To:* ${targetEmail}`,
        `• *Subject:* ${subject}`,
        `• *Body:*\n${emailBody}`,
        '',
        `Reply *send* or *👍* to send this email via Gmail, or *reject* to discard.`,
      ].join('\n'),
      provider: 'local',
      createdApproval: draft,
      mutated: true,
    };
  }

  // 1d. Live Gmail Inbox / Search (`check my emails`, `unread emails`, `search gmail ...`)
  if (/^(?:check|show|list|read|search|find|get)\s+(?:my\s+)?(?:unread\s+|recent\s+|latest\s+)?(?:e?mails?|gmail|inbox)\b/i.test(cleanPrompt)) {
    const isUnread = /\bunread\b/i.test(cleanPrompt);
    const fromMatch = cleanPrompt.match(/\bfrom\s+(.+)$/i);
    const aboutMatch = cleanPrompt.match(/\b(?:about|for|matching)\s+(.+)$/i);
    let q = isUnread ? 'is:unread in:inbox' : 'in:inbox';
    if (fromMatch) q = `from:${fromMatch[1].trim()}`;
    else if (aboutMatch) q = aboutMatch[1].trim();

    const res = await listGmailMessages(state, q, 6);
    if (!res.ok) {
      return {
        reply: `${res.error}\n\nConnect link: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const msgs = res.messages || [];
    if (msgs.length === 0) {
      return { reply: `No emails found matching "${q}".`, provider: 'local', mutated: false };
    }
    const lines = [`*Gmail (${q}):*`];
    for (const m of msgs) {
      lines.push(`• *${m.subject}*\n  From: ${m.from}${m.date ? ` • ${m.date}` : ''}\n  ${m.snippet.slice(0, 140)}`);
    }
    return { reply: lines.join('\n\n'), provider: 'local', mutated: false };
  }

  // 1e. Live Google Sheets (`list my sheets`, `read sheet <name>`)
  if (/^(?:list|show|find|get)\s+(?:my\s+)?(?:google\s+)?sheets?\b/i.test(cleanPrompt)) {
    const res = await searchGoogleDriveFiles(state, '', 'application/vnd.google-apps.spreadsheet', 8);
    if (!res.ok) {
      return {
        reply: `${res.error}\n\nConnect link: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const files = res.files || [];
    if (files.length === 0) {
      return { reply: 'No Google Sheets found in your Drive.', provider: 'local', mutated: false };
    }
    const lines = ['*Your Recent Google Sheets:*'];
    for (const f of files) {
      lines.push(`• *${f.name}*\n  ${f.webViewLink}`);
    }
    lines.push('', 'Tip: text `read sheet <sheet name>` to inspect its rows.');
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  const readSheetMatch = cleanPrompt.match(/^(?:read|open|show|check)\s+(?:google\s+)?sheet\s+(.+)$/i);
  if (readSheetMatch) {
    const sheetQuery = readSheetMatch[1].trim().replace(/^["']|["']$/g, '');
    const searchRes = await searchGoogleDriveFiles(
      state,
      sheetQuery,
      'application/vnd.google-apps.spreadsheet',
      3
    );
    if (!searchRes.ok) {
      return {
        reply: `${searchRes.error}\n\nConnect link: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const sheet = searchRes.files?.[0];
    if (!sheet) {
      return { reply: `Could not find a Google Sheet named "${sheetQuery}".`, provider: 'local', mutated: false };
    }
    const rowsRes = await readGoogleSheetRows(state, sheet.id, 'A1:H15');
    if (!rowsRes.ok) {
      return { reply: `Found *${sheet.name}*, but couldn't read rows: ${rowsRes.error}`, provider: 'local', mutated: false };
    }
    const rows = rowsRes.rows || [];
    const lines = [`*Google Sheet: ${sheet.name}* (${rows.length} rows previewed)`, sheet.webViewLink, ''];
    for (const row of rows.slice(0, 12)) {
      lines.push(`• ${row.join(' | ')}`);
    }
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  // 1f. Live Google Calendar (`my calendar`, `meetings today`, `upcoming meetings`)
  if (/(?:my\s+calendar|calendar\s+today|upcoming\s+meetings?|meetings?\s+today|schedule\s+today)/i.test(cleanPrompt)) {
    const res = await listCalendarEvents(state, 7);
    if (!res.ok) {
      return {
        reply: `${res.error}\n\nConnect link: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const events = res.events || [];
    if (events.length === 0) {
      return { reply: 'No upcoming Google Calendar events in the next 7 days.', provider: 'local', mutated: false };
    }
    const lines = ['*Upcoming Google Calendar Events:*'];
    for (const ev of events) {
      lines.push(`• *${ev.summary}* — ${formatIstTimestamp(ev.start)} IST${ev.location ? ` (${ev.location})` : ''}`);
    }
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  // 1g. Live Google Drive Listing & Search (Forms, Folders, Docs, Slides, or keyword search)
  const driveListTypeMatch = cleanPrompt.match(
    /^(?:list|show|get|find|check)\s+(?:all\s+)?(?:the\s+|my\s+)?(?:google\s+)?(forms?|folders?|docs?|documents?|slides?|presentations?)(?:\s+in\s+(?:my\s+)?(?:google\s+)?drive)?$/i
  );
  if (driveListTypeMatch) {
    const rawType = driveListTypeMatch[1].toLowerCase();
    const mime = resolveDriveMimeType(rawType);
    const label = rawType.startsWith('folder')
      ? 'Google Drive Folders'
      : rawType.startsWith('form')
        ? 'Google Forms'
        : rawType.startsWith('doc')
          ? 'Google Docs'
          : 'Google Slides';
    const res = await searchGoogleDriveFiles(state, '', mime, 25);
    if (!res.ok) {
      return {
        reply: `${res.error}\n\nConnect link: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const files = res.files || [];
    if (files.length === 0) {
      return {
        reply: `No ${label} found in your connected Google Drive (${state.settings.googleOAuth?.email || 'linked account'}).`,
        provider: 'local',
        mutated: false,
      };
    }
    const lines = [`*Your ${label} (${files.length}):*`];
    for (const f of files) {
      lines.push(`• *${f.name}*\n  ${f.webViewLink}`);
    }
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  const driveMatch = cleanPrompt.match(/^(?:search|find)\s+(?:google\s+)?drive\s+(?:for\s+)?(.+)$|^find\s+(?:file\s+)?(.+?)\s+in\s+(?:google\s+)?drive$/i);
  if (driveMatch) {
    const q = (driveMatch[1] || driveMatch[2] || '').trim();
    const res = await searchGoogleDriveFiles(state, q, undefined, 15);
    if (!res.ok) {
      return {
        reply: `${res.error}\n\nConnect link: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const files = res.files || [];
    if (files.length === 0) {
      return { reply: `No Google Drive files matched "${q}".`, provider: 'local', mutated: false };
    }
    const lines = [`*Google Drive matches for "${q}":*`];
    for (const f of files) {
      lines.push(`• *${f.name}*\n  ${f.webViewLink}`);
    }
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  // 2. Reject pending draft
  if (/^(reject|cancel|discard|ðŸ‘Ž|❌)(\s+([a-z0-9_-]+))?$/i.test(cleanPrompt)) {
    const idMatch = cleanPrompt.match(/^(?:reject|cancel|discard)\s+([a-z0-9_-]+)$/i);
    const targetId = idMatch?.[1];
    const draft = targetId
      ? state.approvals.find((a) => a.status === 'pending' && a.id === targetId)
      : state.approvals.find((a) => a.status === 'pending');

    if (!draft) {
      return {
        reply: 'No pending approval drafts to reject.',
        provider: 'local',
        mutated: false,
      };
    }

    draft.status = 'rejected';
    draft.resolvedAt = now;
    return {
      reply: `Discarded draft to *${draft.targetName}*. Nothing was sent.`,
      provider: 'local',
      rejectedDraft: draft,
      mutated: true,
    };
  }

  // 2b-extra. Natural-language Qone Capabilities & Active Digests Overview + Reminder List
  if (/^(?:what\s+(?:all\s+)?can\s+you\s+do|your\s+capabilities|features)\b/i.test(cleanPrompt)) {
    const activeDigests = (state.automations || []).map(
      (a) => `• *${a.name}*: ${a.scheduleTimeIst} IST (${a.active ? 'ON' : 'OFF'})`
    );
    const activeReminders = (state.reminders || []).filter((r) => r.status === 'scheduled').length;
    return {
      reply: [
        `Here's what *${state.settings.brandName}* can do for you right here on WhatsApp:`,
        '',
        '*WhatsApp*',
        '• Read, search & triage all your chats (including today\'s brief in *Sorted / Waiting on you / FYI*)',
        '• Draft replies in your own writing voice and send only after your *👍 / send / yes*',
        '• Schedule WhatsApp messages & set reminders for any IST time',
        '• Transcribe voice notes (English, Hindi, Kannada)',
        '',
        '*Follow-through*',
        '• Multi-day Missions & Commitment Radar',
        '• Personal Wiki memory (`save to wiki: ...`)',
        '',
        '*Google Workspace (1-Click OAuth)*',
        '• Gmail: read, search & draft emails (approval-first)',
        '• Google Calendar, Google Sheets & Google Drive',
        '',
        `*Your Scheduled Digests* (${activeReminders} active reminder${activeReminders === 1 ? '' : 's'}):`,
        ...(activeDigests.length > 0 ? activeDigests : ['• Morning digest: 08:00 IST (ON)']),
        '',
        'Want me to brief you on today, set a reminder, or connect Google?',
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  if (/^(?:list|show|my|upcoming)\s+reminders?$/i.test(cleanPrompt)) {
    const scheduled = (state.reminders || []).filter((r) => r.status === 'scheduled');
    if (scheduled.length === 0) {
      return {
        reply: 'No upcoming reminders or scheduled messages right now. Try: *"Remind me at 6 PM to call Pavana"* or *"Schedule a message to Akarsh tomorrow at 9 AM saying ..."*.',
        provider: 'local',
        mutated: false,
      };
    }
    const lines = [`*Upcoming Reminders & Scheduled Messages (${scheduled.length}):*`];
    for (const r of scheduled.slice(0, 10)) {
      const label = r.kind === 'scheduled_whatsapp' ? `WhatsApp to *${r.targetName}*` : 'Reminder';
      lines.push(`• [${r.dueLabelIst}] ${label}: "${r.message}"`);
    }
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  // 2b. Help cheat sheet right inside WhatsApp
  if (/^(help|commands|\?)$/i.test(cleanPrompt)) {
    return {
      reply: [
        `*${state.settings.brandName} — WhatsApp Commands*`,
        `_(Your personal executive assistant — just ask naturally!)_`,
        '',
        '• *start setup* / *hello* — Run the 4-step welcome interview',
        '• *morning briefing* — Daily digest of chats, missions & approvals',
        '• *radar* / *who is waiting* — Needs You / Waiting / Later triage',
        '• *draft message to [Name] saying [text]* — Drafts with approval guardrail',
        '• *approve* / *👍* or *reject* — Send or discard the latest draft',
        '• *mission: [goal]* — Track a multi-day autonomous follow-up goal',
        '• *save to wiki: [note]* — Store SOPs, pricing, or links in memory',
        '• *block [Name]* / *unblock [Name]* — Hide personal chats from AI',
        '• *Voice notes* — Speak in English, Hindi, or Kannada!',
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 2d. Toggle Executive Digests right inside WhatsApp ("turn on afternoon check-in", "pause evening wrap-up")
  const digestToggleMatch = cleanPrompt.match(
    /^(turn\s+on|turn\s+off|enable|disable|pause|resume)\s+(?:the\s+)?(.+?(?:digest|briefing|check[\s-]?in|wrap[\s-]?up|review|radar).*)$/i
  );
  if (digestToggleMatch) {
    const enable = /^(turn\s+on|enable|resume)$/i.test(digestToggleMatch[1].trim());
    const target = digestToggleMatch[2].trim().toLowerCase();
    const matchedAuto = (state.automations || []).find(
      (a) =>
        a.name.toLowerCase().includes(target) ||
        target.split(/\s+/).some((w) => w.length >= 4 && a.name.toLowerCase().includes(w))
    );
    if (matchedAuto) {
      matchedAuto.active = enable;
      return {
        reply: `✅ *${matchedAuto.name}* (${matchedAuto.scheduleTimeIst} IST) is now *${enable ? 'ON' : 'PAUSED'}*.`,
        provider: 'local',
        mutated: true,
      };
    }
  }

  // 2e. Per-Chat Autonomous Mode ("send to Akarsh without drafts" / "require approval for Akarsh")
  const autoModeMatch = cleanPrompt.match(
    /^(?:send\s+to\s+(.+?)\s+without\s+drafts?|enable\s+autonomous\s+(?:mode\s+)?for\s+(.+)|require\s+approval\s+for\s+(.+)|disable\s+autonomous\s+(?:mode\s+)?for\s+(.+))$/i
  );
  if (autoModeMatch) {
    const enableAuto = Boolean(autoModeMatch[1] || autoModeMatch[2]);
    const targetName = (autoModeMatch[1] || autoModeMatch[2] || autoModeMatch[3] || autoModeMatch[4] || '').trim();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return { reply: `Could not find a synced chat matching *${targetName}*.`, provider: 'local', mutated: false };
    }
    chat.sendsWithoutAsking = enableAuto;
    return {
      reply: enableAuto
        ? `⚡ *Autonomous Mode ON* for *${chat.name}*: future messages you ask me to send to them will deliver immediately without asking for draft approval.`
        : `🔒 *Approval-First ON* for *${chat.name}*: I will always show a draft for your 👍 before sending.`,
      provider: 'local',
      mutated: true,
    };
  }

  // 2f. Snooze Chat/Matter ("snooze NH until tomorrow morning / later today / next week")
  const snoozeMatch = cleanPrompt.match(
    /^snooze\s+(.+?)(?:\s+(?:until|for)\s+(later\s+today|tomorrow(?:\s+morning)?|next\s+week|\d+\s*(?:h|hr|hrs|hours?)))?$/i
  );
  if (snoozeMatch) {
    const targetName = snoozeMatch[1].trim();
    const when = (snoozeMatch[2] || 'tomorrow morning').toLowerCase();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return { reply: `Could not find a synced chat matching *${targetName}*.`, provider: 'local', mutated: false };
    }
    const baseMs = Date.now();
    const addMs = when.includes('next week')
      ? 7 * 86400_000
      : when.includes('tomorrow')
        ? 18 * 3600_000
        : when.includes('later')
          ? 4 * 3600_000
          : (parseInt(when, 10) || 4) * 3600_000;
    chat.snoozedUntil = new Date(baseMs + addMs).toISOString();
    chat.triage = 'later';
    return {
      reply: `😴 Snoozed *${chat.name}* until *${formatIstTimestamp(chat.snoozedUntil)} IST* (moved to Later).`,
      provider: 'local',
      mutated: true,
    };
  }

  // 2g. One-Word Kill Switch ("pause everything" / "resume sending")
  if (/^(pause\s+everything|stop\s+all\s+sends?|pause\s+sends?)$/i.test(cleanPrompt)) {
    state.settings.globalSendPolicy = 'never';
    return {
      reply: '🛑 *All Outbound Sends Paused.* Qone will keep reading & briefing you, and will NOT send anything to anyone until you say *"resume sending"*.',
      provider: 'local',
      mutated: true,
    };
  }
  if (/^(resume\s+sending|unpause|resume\s+everything)$/i.test(cleanPrompt)) {
    state.settings.globalSendPolicy = 'ask_first';
    return {
      reply: '✅ *Outbound Sending Resumed* (Approval-First guardrail ON).',
      provider: 'local',
      mutated: true,
    };
  }

  // 2h. Stop Repeating Reminders / Mark Mission Done / Quick Brief Close ("2 done", "drop 3")
  if (/^(stop\s+reminders?|cancel\s+reminders?)$/i.test(cleanPrompt)) {
    let cancelled = 0;
    for (const r of state.reminders || []) {
      if (r.status === 'scheduled' && r.repeatMinutes) {
        r.status = 'cancelled';
        cancelled++;
      }
    }
    return {
      reply: cancelled > 0 ? `✅ Stopped ${cancelled} repeating reminder(s).` : 'No active repeating reminders right now.',
      provider: 'local',
      mutated: cancelled > 0,
    };
  }

  if (/^(mark\s+mission\s+done|mission\s+done|complete\s+mission)$/i.test(cleanPrompt)) {
    const m = (state.missions || []).find((x) => x.status === 'active' || x.status === 'waiting_reply' || x.status === 'escalated');
    if (!m) return { reply: 'No active missions right now.', provider: 'local', mutated: false };
    m.status = 'completed';
    m.log.push({ time: now, note: 'Marked completed by owner.' });
    return { reply: `✅ Mission completed: *${m.title}*`, provider: 'local', mutated: true };
  }

  const quickCloseMatch = cleanPrompt.match(/^(?:(\d+)\s+done|drop\s+(\d+)|done\s+(\d+))$/i);
  if (quickCloseMatch) {
    const num = Number(quickCloseMatch[1] || quickCloseMatch[2] || quickCloseMatch[3]);
    const matters = (state.matters || []).filter((m) => !m.done);
    const targetMatter = matters[num - 1];
    if (targetMatter) {
      targetMatter.done = true;
      targetMatter.bucket = 'later';
      return {
        reply: `✅ Closed item #${num}: *${targetMatter.title}* (${targetMatter.chatName}).`,
        provider: 'local',
        mutated: true,
      };
    }
  }

  // 2i. AI Usage Dashboard Stats right inside WhatsApp ("usage", "show my usage")
  if (/^(?:show\s+my\s+|my\s+)?usage$/i.test(cleanPrompt)) {
    const u = state.usage || { dateIst: 'today', turnsToday: 1, dailyLimit: 500, byFeature: {}, last7Days: [] };
    const pct = Math.min(100, Math.round((u.turnsToday / Math.max(1, u.dailyLimit)) * 100));
    const breakdown = Object.entries(u.byFeature || {})
      .map(([k, v]) => `• ${k}: ${v}`)
      .join('\n');
    return {
      reply: [
        `📊 *Qone AI Usage (${u.dateIst} IST)*`,
        `• Today: *${u.turnsToday} / ${u.dailyLimit}* turns (${pct}%)`,
        breakdown ? `\n*By Feature:*\n${breakdown}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 2j. Per-Chat Private Notes ("remember for <Chat>: <convention>")
  const chatNoteMatch = cleanPrompt.match(/^remember\s+for\s+(.+?)\s*[:\-]\s*(.+)$/i);
  if (chatNoteMatch) {
    const targetChat = chatNoteMatch[1].trim();
    const noteText = chatNoteMatch[2].trim();
    const matched = findMatchingChat(state, targetChat);
    const key = matched?.name || targetChat;
    if (!state.chatNotes) state.chatNotes = {};
    state.chatNotes[key] = noteText;
    return {
      reply: `📝 Saved private convention for *${key}*:\n"${noteText}"\n_(I will follow this automatically in future drafts & summaries for ${key}.)_`,
      provider: 'local',
      mutated: true,
    };
  }

  // 2k. Mid-Task Skill Authoring ("teach skill: <Name> — <Instructions>" / "forget skill <Name>")
  const teachSkillMatch = cleanPrompt.match(/^(?:teach\s+skill|new\s+skill|save\s+skill)\s*[:\-]\s*(.+)$/i);
  if (teachSkillMatch) {
    const raw = teachSkillMatch[1].trim();
    const parts = raw.split(/\s+[—\-]\s+|:\s+/);
    const skillName = parts.length > 1 ? parts[0].trim() : raw.slice(0, 40);
    const instructions = parts.length > 1 ? parts.slice(1).join(' — ').trim() : raw;
    const existing = state.assistantSkills.find((s) => s.name.toLowerCase() === skillName.toLowerCase());
    if (existing) {
      existing.instructions = instructions;
      existing.enabled = true;
      existing.updatedAt = now;
    } else {
      state.assistantSkills.unshift({
        id: `skill-${Date.now()}`,
        name: skillName,
        type: 'custom',
        description: instructions.slice(0, 120),
        instructions,
        enabled: true,
        updatedAt: now,
      });
    }
    return {
      reply: `🧠 *Skill Learned & Activated:* *${skillName}*\n• Procedure: ${instructions}`,
      provider: 'local',
      mutated: true,
    };
  }

  const forgetSkillMatch = cleanPrompt.match(/^forget\s+skill\s+(.+)$/i);
  if (forgetSkillMatch) {
    const target = forgetSkillMatch[1].trim().toLowerCase();
    const before = state.assistantSkills.length;
    state.assistantSkills = state.assistantSkills.filter((s) => !s.name.toLowerCase().includes(target));
    return {
      reply:
        state.assistantSkills.length < before
          ? `🗑️ Forgot custom skill matching *${forgetSkillMatch[1].trim()}*.`
          : `No skill found matching *${forgetSkillMatch[1].trim()}*.`,
      provider: 'local',
      mutated: state.assistantSkills.length < before,
    };
  }

  // 2l. Watch-and-Act Event Rules ("when <keyword/pdf> arrives, <alert me / save to wiki / log to sheet X>" & "list rules")
  if (/^(?:list|show|my)\s+(?:watch\s+)?rules$/i.test(cleanPrompt)) {
    const rules = state.watchRules || [];
    if (rules.length === 0) {
      return {
        reply: 'No Watch-and-Act rules yet. Try: *"When an invoice PDF arrives, save to wiki"* or *"When urgent arrives, alert me"*.',
        provider: 'local',
        mutated: false,
      };
    }
    return {
      reply: [
        `👁️ *Active Watch-and-Act Rules (${rules.length}):*`,
        ...rules.map((r) => `• *${r.name}* [${r.active ? 'ON' : 'OFF'}] — triggers on ${r.triggerType} "${r.matchValue}" → ${r.actionType} (${r.triggerCount} hits)`),
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  const watchRuleMatch = cleanPrompt.match(
    /^(?:whenever|when)\s+(?:a|an)?\s*(.+?)\s+(?:arrives?|comes?\s+in|messages?\s+me)\s*,?\s*(.+)$/i
  );
  if (watchRuleMatch) {
    const cond = watchRuleMatch[1].trim();
    const act = watchRuleMatch[2].trim();
    const isDoc = /\b(pdf|document|invoice|file|receipt)\b/i.test(cond);
    const sheetMatch = act.match(/sheet\s+["']?([^"']+?)["']?$/i);
    const actionType: WatchRule['actionType'] = sheetMatch
      ? 'log_to_sheet'
      : /\bwiki\b/i.test(act)
        ? 'save_to_wiki'
        : 'alert_owner';
    const rule: WatchRule = {
      id: `rule-${Date.now()}`,
      name: `${cond.slice(0, 28)} → ${actionType.replace('_', ' ')}`,
      triggerType: isDoc ? 'media_document' : 'keyword',
      matchValue: isDoc ? cond.replace(/\b(pdf|document|file)\b/gi, '').trim() : cond,
      actionType,
      actionConfig: sheetMatch ? { sheetName: sheetMatch[1].trim() } : undefined,
      active: true,
      triggerCount: 0,
      createdAt: now,
    };
    if (!Array.isArray(state.watchRules)) state.watchRules = [];
    state.watchRules.unshift(rule);
    return {
      reply: `👁️ *Watch-and-Act Rule Active:*\n• Trigger: ${rule.triggerType} (${rule.matchValue || 'any document'})\n• Action: *${rule.actionType.replace('_', ' ')}*${rule.actionConfig?.sheetName ? ` (Sheet: ${rule.actionConfig.sheetName})` : ''}`,
      provider: 'local',
      mutated: true,
    };
  }

  // 2m. Sales AI Stack — Unified Meeting/Call Context Ingestion ("meeting notes: ...", "call notes: ...")
  const meetingNotesMatch = cleanPrompt.match(
    /^(?:meeting\s+notes?|call\s+notes?|gmeet\s+notes?|log\s+meeting|save\s+meeting)\s*[:\-]\s*([\s\S]+)$/i
  );
  if (meetingNotesMatch) {
    recordUsageTurn(state, 'meeting_context');
    const rawText = meetingNotesMatch[1].trim();
    const { entry } = await ingestMeetingContext(state, {
      rawText,
      source: /gmeet|google\s+meet/i.test(cleanPrompt) ? 'gmeet' : 'voice_note',
    });
    const commitLines =
      entry.commitments.length > 0
        ? entry.commitments.map((c) => `• *${c.owner}*: ${c.task} _(Due: ${c.deadline || 'TBD'})_`).join('\n')
        : '• No specific team commitments detected.';
    return {
      reply: [
        `🎙️ *Meeting Context Saved:* *${entry.title}*`,
        entry.clientName ? `• Client: *${entry.clientName}*` : '',
        `• Summary: ${entry.summary}`,
        '',
        `*Extracted Commitments:*`,
        commitLines,
        '',
        `Next: reply *"delegate tasks"* to assign these to your team on WhatsApp + start Missions, or *"build proposal for ${entry.clientName || 'client'}"* to generate a branded Proposal PDF!`,
      ]
        .filter(Boolean)
        .join('\n'),
      provider: 'openai',
      mutated: true,
    };
  }

  // 2n. Sales AI Stack — Delegate Team Tasks from Latest Meeting Context
  if (/^(?:delegate\s+tasks?|assign\s+team\s+tasks?|assign\s+commitments?)$/i.test(cleanPrompt)) {
    const latestCtx = (state.meetingContexts || [])[0];
    if (!latestCtx) {
      return {
        reply: 'No meeting contexts saved yet. Send *"meeting notes: <what was discussed and who owns what>"* first!',
        provider: 'local',
        mutated: false,
      };
    }
    const { drafts, missions, unmatched } = delegateCommitmentsToTeam(state, latestCtx);
    const lines = [
      `🚀 *Team Delegation Staged from "${latestCtx.title}"*`,
      `• Staged *${drafts.length}* WhatsApp task draft(s) & created *${missions.length}* active Mission(s):`,
      ...drafts.map((d) => `  - *${d.targetName}* (+${d.targetPhone}): "${d.message.slice(0, 90)}"`),
    ];
    if (unmatched.length > 0) {
      lines.push('', `*Could not match phone number for:*`, ...unmatched.map((u) => `• ${u}`));
    }
    if (drafts.length > 0) {
      lines.push('', 'Reply *send* / *👍* to approve and dispatch the latest task draft!');
    }
    return {
      reply: lines.join('\n'),
      provider: 'local',
      createdApproval: drafts[0],
      mutated: drafts.length > 0 || missions.length > 0,
    };
  }

  // 2o. Sales AI Stack — Auto Proposal PDF Builder ("build proposal for <Client>")
  const proposalMatch = cleanPrompt.match(
    /^(?:build|create|generate|make)\s+(?:a\s+)?proposal\s+(?:pdf\s+)?for\s+(.+)$/i
  );
  if (proposalMatch) {
    recordUsageTurn(state, 'proposal_pdf');
    const clientName = proposalMatch[1].trim();
    const res = await buildProposalPdfFromContext(state, { clientName });
    const ownerPhone = normalizeDigits(state.settings.ownerPhone || '');
    if (ownerPhone) {
      await uploadAndSendMetaCloudMedia({
        toPhone: ownerPhone,
        buffer: res.pdfBuffer,
        mimeType: 'application/pdf',
        fileName: res.fileName,
        mediaType: 'document',
        caption: `Proposal PDF for ${clientName}`,
      }).catch(() => {});
    }

    let createdApproval: ApprovalDraft | undefined;
    let emailApproval: ApprovalDraft | undefined;
    if (res.clientPhone) {
      const draft: ApprovalDraft = {
        id: `prop-wa-${Date.now()}`,
        channel: 'whatsapp',
        targetPhone: normalizeWhatsAppPhone(res.clientPhone),
        targetName: clientName,
        message: res.summaryText,
        attachmentPath: res.filePath,
        attachmentName: res.fileName,
        reason: `Proposal PDF (WhatsApp) for ${clientName}`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(draft);
      createdApproval = draft;
    }
    if (res.clientEmail && state.settings.googleOAuth?.accessToken) {
      const mailDraft: ApprovalDraft = {
        id: `prop-mail-${Date.now() + 1}`,
        channel: 'email',
        targetPhone: '',
        targetEmail: res.clientEmail,
        subject: `Proposal for ${clientName} — ${state.settings.brandName}`,
        targetName: `${clientName} (${res.clientEmail})`,
        message: res.summaryText,
        attachmentPath: res.filePath,
        attachmentName: res.fileName,
        reason: `Proposal PDF (Gmail Attachment) for ${clientName}`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(mailDraft);
      emailApproval = mailDraft;
      if (!createdApproval) createdApproval = mailDraft;
    }

    const deliveryLines = [
      `📄 *Proposal PDF Generated & Sent to You Above:* \`${res.fileName}\``,
      createdApproval && createdApproval.channel === 'whatsapp'
        ? `• *WhatsApp PDF Draft Ready:* ${clientName} (+${createdApproval.targetPhone})`
        : '',
      emailApproval
        ? `• *Gmail PDF Attachment Draft Ready:* ${res.clientEmail} (Subject: ${emailApproval.subject})`
        : '',
      '',
      createdApproval
        ? `Message:\n> ${res.summaryText}\n\n_Reply *send* or react 👍 to deliver!_`
        : `(Tell me ${clientName}'s WhatsApp number or email if you'd like me to stage delivery on WhatsApp + Gmail.)`,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      reply: deliveryLines,
      provider: 'openai',
      createdApproval,
      mutated: Boolean(createdApproval || emailApproval),
    };
  }

  // 2o-extra. Voice-First Mode, Proactive Auto-Drafts Toggle, Team Directory, n8n Workflow Registry & On-Demand Meet Sync
  if (/^(turn\s+on|enable|turn\s+off|disable)\s+voice\s+(?:reply\s+)?mode$/i.test(cleanPrompt)) {
    const on = /^(turn\s+on|enable)/i.test(cleanPrompt);
    state.settings.voiceReplyMode = on;
    return {
      reply: on
        ? '🎙️ *Voice-First Driving Mode ON:* When you send a voice note, Qone will reply with a spoken voice note too.'
        : '🔇 *Voice-First Driving Mode OFF:* Qone will reply in text.',
      provider: 'local',
      mutated: true,
    };
  }

  if (/^(turn\s+on|enable|turn\s+off|disable)\s+proactive\s+(?:auto[\s-]?)?drafts?$/i.test(cleanPrompt)) {
    const on = /^(turn\s+on|enable)/i.test(cleanPrompt);
    state.settings.proactiveDraftSuggestions = on;
    return {
      reply: on
        ? '⚡ *Proactive Auto-Draft Suggestions ON:* When an important contact messages you and awaits a reply, Qone will automatically send you a ready-to-approve draft card here.'
        : '⏸️ *Proactive Auto-Draft Suggestions OFF:* Qone will only draft replies when you ask.',
      provider: 'local',
      mutated: true,
    };
  }

  const addTeamMatch = cleanPrompt.match(
    /^(?:add\s+team(?:\s+member)?|register\s+team(?:\s+member)?)\s*[:\-]\s*([^,\-|]+)[,\-|]\s*([^,\-|]+)(?:[,\-|]\s*(.+))?$/i
  );
  if (addTeamMatch) {
    const name = addTeamMatch[1].trim();
    const role = addTeamMatch[2].trim();
    const rawThird = (addTeamMatch[3] || '').trim();
    const matchedChat = findMatchingChat(state, name);
    const savedContact = (state.contacts || []).find((c) => c.name.toLowerCase().includes(name.toLowerCase()));
    const phone = normalizeWhatsAppPhone(rawThird || matchedChat?.phone || savedContact?.phone || '');
    if (!Array.isArray(state.teamDirectory)) state.teamDirectory = [];
    state.teamDirectory = state.teamDirectory.filter((t) => t.name.toLowerCase() !== name.toLowerCase());
    state.teamDirectory.unshift({
      id: `team-${Date.now()}`,
      name,
      role,
      phone,
      skills: role.split(/[/,&]+/).map((s) => s.trim()).filter(Boolean),
    });
    return {
      reply: `👥 *Team Member Saved to Qone Flow:*\n• *${name}* — ${role}${phone ? ` (+${phone})` : ' (add phone number in /today → Work → Team)'}\n_Future meeting commitments mentioning "${role}" will auto-route to ${name}!_`,
      provider: 'local',
      mutated: true,
    };
  }

  const addWfMatch = cleanPrompt.match(
    /^(?:add\s+(?:n8n\s+)?workflow|connect\s+(?:n8n\s+)?workflow)\s*[:\-]\s*(.+?)\s*[\-|]\s*(https?:\/\/\S+)(?:\s*[\-|]\s*(.+))?$/i
  );
  if (addWfMatch) {
    const wfName = addWfMatch[1].trim();
    const webhookUrl = addWfMatch[2].trim();
    const desc = (addWfMatch[3] || `n8n workflow: ${wfName}`).trim();
    if (!Array.isArray(state.n8nWorkflows)) state.n8nWorkflows = [];
    state.n8nWorkflows = state.n8nWorkflows.filter((w) => w.name.toLowerCase() !== wfName.toLowerCase());
    state.n8nWorkflows.unshift({
      id: `wf-${Date.now()}`,
      name: wfName,
      description: desc,
      webhookUrl,
      active: true,
      createdAt: now,
    });
    return {
      reply: `🔌 *n8n Workflow Connected:* *${wfName}*\n• Webhook: ${webhookUrl}\n• Run it anytime by texting: *"run workflow ${wfName}"*`,
      provider: 'local',
      mutated: true,
    };
  }

  if (/^(?:list|show|my)\s+(?:n8n\s+)?workflows$/i.test(cleanPrompt)) {
    const wfs = state.n8nWorkflows || [];
    if (wfs.length === 0) {
      return {
        reply: 'No external n8n workflows registered yet. Connect any n8n webhook with:\n`add workflow: Lead Scraper - https://n8n.srv1871828.hstgr.cloud/webhook/...`',
        provider: 'local',
        mutated: false,
      };
    }
    return {
      reply: [
        `🔌 *Connected n8n Workflows (${wfs.length}):*`,
        ...wfs.map((w) => `• *${w.name}* [${w.active ? 'ON' : 'OFF'}] — ${w.description}`),
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  if (/^(?:sync|refresh|update)\s+(?:my\s+)?(?:google\s+)?contacts$/i.test(cleanPrompt)) {
    const gcRes = await listGoogleContacts(state);
    if (!gcRes.ok) {
      return {
        reply: `${gcRes.error}\n\nConnect Google: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const phoneMap = new Map<string, string>();
    for (const c of state.contacts || []) {
      if (c.phone && c.name) phoneMap.set(c.phone.replace(/\D/g, ''), c.name);
    }
    for (const gc of gcRes.contacts || []) {
      phoneMap.set(gc.phone, gc.name);
    }
    state.contacts = Array.from(phoneMap.entries()).map(([phone, name]) => ({ phone, name }));
    let renamed = 0;
    for (const chat of state.chats) {
      if (chat.isGroup || !chat.phone) continue;
      const d = chat.phone.replace(/\D/g, '');
      const realName = phoneMap.get(d) || (d.length >= 10 ? phoneMap.get(`91${d.slice(-10)}`) : undefined);
      if (realName && realName !== chat.name) {
        chat.name = realName;
        renamed++;
      }
    }
    return {
      reply: `Synced *${gcRes.contacts?.length || 0} Google Contacts* and restored *${renamed}* chat names to your saved phonebook names.`,
      provider: 'local',
      mutated: true,
    };
  }

  if (/^(?:sync|pull|import)\s+(?:my\s+)?(?:google\s+)?meet(?:\s+(?:transcripts?|notes?|recordings?))?$/i.test(cleanPrompt)) {
    const syncRes = await fetchRecentGoogleMeetTranscripts(state, state.syncedMeetDriveFileIds || []);
    if (!syncRes.ok) {
      return {
        reply: `${syncRes.error}\n\nConnect Google: ${buildGoogleConnectUrl(state)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const items = syncRes.transcripts || [];
    if (items.length === 0) {
      return {
        reply: '🎙️ Checked your Google Drive — no new Google Meet transcripts or Gemini meeting notes found since your last sync.',
        provider: 'local',
        mutated: false,
      };
    }
    if (!Array.isArray(state.syncedMeetDriveFileIds)) state.syncedMeetDriveFileIds = [];
    const cards: string[] = [];
    for (const tr of items) {
      const { entry } = await ingestMeetingContext(state, {
        rawText: tr.text,
        source: 'gmeet',
        titleHint: tr.name,
      });
      state.syncedMeetDriveFileIds.push(tr.id);
      cards.push(formatPostMeetingActionCard(entry));
    }
    state.lastMeetSyncAt = now;
    return {
      reply: cards.join('\n\n---\n\n'),
      provider: 'openai',
      mutated: true,
    };
  }

  const groupCatchupMatch = cleanPrompt.match(
    /^(?:what\s+did\s+i\s+miss\s+in|catch\s+up\s+on|summarize\s+group)\s+(.+?)(\s+today)?\??$/i
  );
  if (groupCatchupMatch) {
    const groupQuery = groupCatchupMatch[1].trim();
    const matchedGroup = state.chats.find(
      (c) =>
        !c.archived &&
        c.permission !== 'blocked' &&
        c.name.toLowerCase().includes(groupQuery.toLowerCase())
    );
    if (matchedGroup && matchedGroup.messages.length > 0) {
      const recentMsgs = matchedGroup.messages.slice(-25);
      const transcript = recentMsgs
        .map((m) => `[${formatIstTimestamp(m.timestamp)}] ${m.direction === 'outbound' ? 'You' : m.senderName || matchedGroup.name}: ${m.body}`)
        .join('\n');
      const llmSummary = await callConfiguredLlm(
        state,
        `Summarize this WhatsApp group conversation concisely for ${state.settings.ownerName}. Format with:
*Key Decisions / Updates* (bullets)
*Action Items / Mentions for You* (bullets with person name)
Keep it crisp and WhatsApp-friendly.`,
        `Group: ${matchedGroup.name}\n\n${transcript}`
      );
      if (llmSummary?.text) {
        return {
          reply: `💬 *Group Catch-Up: ${matchedGroup.name}*\n\n${llmSummary.text}`,
          provider: llmSummary.provider,
          mutated: false,
        };
      }
    }
  }

  // 2p. WhatsApp Chat Hygiene ("pin/unpin/mute/unmute/archive <Chat>")
  const hygieneMatch = cleanPrompt.match(/^(pin|unpin|mute|unmute|archive|unarchive|mark\s+read)\s+(?:chat\s+)?(.+)$/i);
  if (hygieneMatch) {
    const actionRaw = hygieneMatch[1].toLowerCase().replace(/\s+/, '_');
    const targetName = hygieneMatch[2].trim();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return { reply: `Could not find a synced chat matching *${targetName}*.`, provider: 'local', mutated: false };
    }
    const targetId = chat.isGroup ? chat.id : chat.phone || chat.id;
    const res = await callWorkerEndpoint('chat-action', { userId, phone: targetId, action: actionRaw });
    return {
      reply: res.ok
        ? `✅ Applied *${actionRaw.replace('_', ' ')}* on *${chat.name}*.`
        : `Could not apply ${actionRaw} on *${chat.name}*: ${res.error}`,
      provider: 'local',
      mutated: false,
    };
  }

  // 2c. Block / Unblock / Read-Only privacy commands right inside WhatsApp
  const privMatch = cleanPrompt.match(/^(block|unblock|read[\s-]?only)\s+(?:chat\s+)?(.+)$/i);
  if (privMatch) {
    const mode = privMatch[1].toLowerCase();
    const targetName = privMatch[2].trim();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return {
        reply: `Could not find a synced chat matching *${targetName}*.`,
        provider: 'local',
        mutated: false,
      };
    }
    chat.permission = mode === 'block' ? 'blocked' : mode === 'unblock' ? 'read_write' : 'read_only';
    return {
      reply: `Privacy updated: *${chat.name}* is now set to *${chat.permission.replace('_', ' ').toUpperCase()}*.`,
      provider: 'local',
      mutated: true,
    };
  }

  // 3. Morning Briefing (Fallback local summary only when OpenAI is not configured; otherwise GPT-4o-mini gives a structured executive brief!)
  if (
    !hasOpenAiKey &&
    (/\b(morning\s+briefing|daily\s+brief|brief\s+me|start\s+my\s+day|executive\s+briefing)\b/i.test(
      lower
    ) ||
      lower === 'briefing')
  ) {
    return {
      reply: buildMorningBriefing(state),
      provider: 'local',
      mutated: false,
    };
  }

  // 4. Commitment Radar & Triage
  if (
    /\b(commitment\s*radar|triage|commitments|needs\s+you|pending\s+replies|who\s+is\s+waiting)\b/i.test(
      lower
    ) ||
    lower === 'radar'
  ) {
    return {
      reply: buildCommitmentRadar(state),
      provider: 'local',
      mutated: false,
    };
  }

  // 5. Create Multi-Day Mission (`mission: ...`)
  const missionMatch = cleanPrompt.match(/^(?:new\s+|create\s+)?mission\s*[:\-]\s*(.+)$/i);
  if (missionMatch) {
    const body = missionMatch[1].trim();
    const byMatch = body.match(/\bby\s+([^,.]+)$/i);
    const deadlineIst = byMatch ? byMatch[1].trim() : 'In 48 hours IST';
    const withMatch = body.match(/\b(?:with|to|for)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/);
    const targetName = withMatch ? withMatch[1].trim() : 'Unassigned';
    const matchedChat = targetName !== 'Unassigned' ? findMatchingChat(state, targetName) : undefined;

    const mission: ClawMission = {
      id: `mission-${Date.now()}`,
      title: body.length > 56 ? `${body.slice(0, 56)}...` : body,
      goal: body,
      targetName: matchedChat?.name || targetName,
      targetPhone: matchedChat?.phone || '',
      deadlineIst,
      status: 'active',
      requireApproval: state.settings.approvalFirstMode,
      checkInIntervalHours: 24,
      log: [{ time: now, note: `Mission created via ${source}.` }],
      createdAt: now,
    };

    state.missions.unshift(mission);
    return {
      reply: [
        `*Mission Activated:* ${mission.title}`,
        `• Target: *${mission.targetName}*${mission.targetPhone ? ` (${mission.targetPhone})` : ''}`,
        `• Deadline: ${mission.deadlineIst}`,
        `• Guardrail: ${mission.requireApproval ? 'Approval-First ON' : 'Autonomous Send'}`,
      ].join('\n'),
      provider: 'local',
      createdMission: mission,
      mutated: true,
    };
  }

  // 5b. List missions
  if (/^(list\s+|show\s+|active\s+)?missions$/i.test(lower)) {
    if (state.missions.length === 0) {
      return {
        reply: 'No missions yet. Start one with `mission: Follow up with <Name> on <Goal> by <Deadline>`.',
        provider: 'local',
        mutated: false,
      };
    }
    const lines = [
      `*Missions (${state.missions.length})*`,
      ...state.missions.slice(0, 10).map(
        (m) => `• *${m.title}* [${m.status}] — ${m.targetName || 'Unassigned'} (Due: ${m.deadlineIst || 'TBD'})`
      ),
    ];
    return { reply: lines.join('\n'), provider: 'local', mutated: false };
  }

  // 6. Save to Personal Wiki (`save to wiki: ...`)
  const wikiMatch = cleanPrompt.match(
    /^(?:save\s+to\s+wiki|wiki\s+save|add\s+to\s+wiki|remember)\s*[:\-]\s*(.+)$/i
  );
  if (wikiMatch) {
    const raw = wikiMatch[1].trim();
    const urlMatch = raw.match(/https?:\/\/\S+/i);
    const parts = raw.split(/\s+[—\-]\s+|:\s+/);
    const title = parts.length > 1 ? parts[0].trim().slice(0, 80) : raw.slice(0, 60);
    const content = parts.length > 1 ? parts.slice(1).join(' — ').trim() : raw;

    const entry: WikiEntry = {
      id: `wiki-${Date.now()}`,
      title,
      category: urlMatch ? 'Link' : 'Note',
      content,
      url: urlMatch ? urlMatch[0] : undefined,
      tags: title
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, '')
        .split(/\s+/)
        .filter((t) => t.length >= 3)
        .slice(0, 5),
      createdAt: now,
    };

    state.wiki.unshift(entry);
    return {
      reply: `*Saved to Personal Wiki:*\n• *${entry.title}* [${entry.category}]\n• ${entry.content}`,
      provider: 'local',
      createdWiki: entry,
      mutated: true,
    };
  }

  // 7. Approval-First Outbound Draft (Fallback regex ONLY when OpenAI is not configured; with OpenAI, GPT-4o-mini drafts natural second-person messages!)
  const sendMatch = !hasOpenAiKey
    ? cleanPrompt.match(
        /^(?:draft\s+(?:a\s+)?(?:message|reply)\s+to|message|reply\s+to|send\s+(?:a\s+message\s+)?to|whatsapp|text|tell)\s+(.+?)\s+(?:saying|that|:)\s+(.+)$/i
      )
    : null;
  if (sendMatch) {
    if (state.settings.globalSendPolicy === 'never') {
      return {
        reply:
          'Sending is paused in Permissions. Switch Global Send Policy to "Ask before sending" to resume outbound messages.',
        provider: 'local',
        mutated: false,
      };
    }

    const rawTarget = sendMatch[1].trim();
    const messageBody = sendMatch[2].trim().replace(/^["']|["']$/g, '');
    const matchedChat = findMatchingChat(state, rawTarget);

    if (matchedChat && matchedChat.permission === 'blocked') {
      return {
        reply: `Blocked: *${matchedChat.name}* is set to \`blocked\` in chat permissions. Update permissions first to message them.`,
        provider: 'local',
        mutated: false,
      };
    }

    if (matchedChat && matchedChat.permission === 'read_only') {
      return {
        reply: `Read-Only Guardrail: *${matchedChat.name}* is set to \`read_only\`. Switch their permission to \`read_write\` in the dashboard to send messages.`,
        provider: 'local',
        mutated: false,
      };
    }

    const digits = normalizeDigits(rawTarget);
    const targetPhone = matchedChat?.phone || (digits.length >= 7 ? digits : '');
    const targetName = matchedChat?.name || rawTarget;

    const draft: ApprovalDraft = {
      id: `appr-${Date.now()}`,
      targetPhone,
      targetName,
      message: messageBody,
      reason: `Requested via ${source}${params.senderName ? ` by ${params.senderName}` : ''}`,
      source,
      status: 'pending',
      createdAt: now,
    };

    state.approvals.unshift(draft);

    if (!state.settings.approvalFirstMode && targetPhone) {
      const sendRes = await dispatchWhatsAppSend(targetPhone, messageBody, userId);
      draft.resolvedAt = now;
      if (sendRes.ok) {
        draft.status = 'approved_sent';
        return {
          reply: `Sent directly (Approval-First OFF) to *${targetName}* (${targetPhone}):\n"${messageBody}"`,
          provider: 'local',
          createdApproval: draft,
          mutated: true,
        };
      } else {
        draft.status = 'failed';
        draft.error = sendRes.error;
        return {
          reply: `Tried sending directly to *${targetName}*, but failed: ${sendRes.error}`,
          provider: 'local',
          createdApproval: draft,
          mutated: true,
        };
      }
    }

    return {
      reply: [
        `*Approval Draft Created* (Guardrail ON)`,
        `• To: *${targetName}*${targetPhone ? ` (${targetPhone})` : ' (add phone in Approvals before sending)'}`,
        `• Draft: "${messageBody}"`,
        '',
        'Reply *approve* / *👍* to send, or *reject* to discard.',
      ].join('\n'),
      provider: 'local',
      createdApproval: draft,
      mutated: true,
    };
  }

  // 8. Generative AI Reasoning (Hard Rules + Personal Instructions + Enabled Assistant Skills + Workspace Context) + Local Fallback
  const hardRulesBlock =
    Array.isArray(state.settings.hardRules) && state.settings.hardRules.length > 0
      ? `HARD RULES (STRICTLY ENFORCE — NEVER VIOLATE):\n${state.settings.hardRules
          .map((rule) => `- ${rule}`)
          .join('\n')}`
      : '';

  const personalInstructionsBlock = state.settings.personalInstructions?.trim()
    ? `PERSONAL INSTRUCTIONS:\n${state.settings.personalInstructions.trim()}`
    : '';

  const enabledAssistantSkills = state.assistantSkills.filter((s) => s.enabled);
  const assistantSkillsBlock =
    enabledAssistantSkills.length > 0
      ? `ENABLED ASSISTANT SKILLS:\n${enabledAssistantSkills
          .map((s) => `- ${s.name}: ${s.description}\n  Instructions: ${s.instructions}`)
          .join('\n')}`
      : '';

  const workspaceContext = buildWorkspaceContext(state);
  const { contextBlock: whatsappHistoryBlock, matchedChats } = buildRelevantWhatsAppHistoryContext(
    state,
    cleanPrompt
  );

  const systemPrompt = [
    `You are ${state.settings.brandName}, a WhatsApp-native executive AI chief-of-staff (Perisclaw-grade clarity).`,
    'Understand natural, casual everyday language — the user never needs to remember special commands.',
    'STRICT INTENT RULE: If the user asks a QUESTION (e.g. "how many...", "what happened...", "who messaged...", "did X reply?"), ONLY ANSWER THE QUESTION accurately from the data. NEVER create an outbound draft or ask for send approval unless the user explicitly asked you to send/text/message/draft/reply/email!',
    'PERISCLAW WHATSAPP FORMATTING RULES (STRICTLY FOLLOW):',
    '- Use clean, scannable blocks separated by a single blank line (never walls of text, NEVER use markdown ### headings, NEVER use --- horizontal divider lines, avoid emoji clutter).',
    '- Use WhatsApp *bold* strictly for the headline metric, short section headers (*Sorted*, *Waiting on you*, *FYI*), and contact/company names.',
    '- Use numbered lists (1., 2., 3.) for actionable briefs (so the user can reply "2 done" or "drop 3") and clean `•` bullets for item breakdowns.',
    '- End with ONE short, natural closing question offering the next helpful step.',
    'Use your tools automatically whenever the user asks about Gmail, Google Sheets, Google Calendar, Google Drive, connecting Google, or sending an email/WhatsApp message.',
    'SAFETY RULE: Never claim you already sent an email or WhatsApp message — always use draft_email_for_approval or draft_whatsapp_for_approval first and ask the user to reply "send" or react 👍.',
    'DRAFTING RULE: When drafting a WhatsApp message with draft_whatsapp_for_approval, ALWAYS rewrite the user\'s instruction into a natural, polite, ready-to-send SECOND-PERSON message addressed directly to the recipient. NEVER copy third-person wording like "that he has to..." verbatim!',
    'WHATSAPP HISTORY RULE: When answering questions about a person\'s last conversation, ALWAYS prefer their DIRECT 1-to-1 chat over group chats, and cite the exact contact/group name, who sent it (You vs them), and the exact original IST date & time from WHATSAPP_MESSAGE_HISTORY.',
    'TODAY BRIEFING RULE: When asked to brief about today, format cleanly like Perisclaw:\n*Today\'s brief, <Day DD Mon>*\n\n*Sorted*\n• *Name*: ...\n\n*Waiting on you*\n• *Name*: ...\n\n*FYI*\n• *Name*: ...\n\nEnd with 1 short closing question.',
    '',
    hardRulesBlock,
    personalInstructionsBlock,
    assistantSkillsBlock,
    whatsappHistoryBlock,
    workspaceContext,
  ]
    .filter(Boolean)
    .join('\n\n');

  // 8a. Primary Multi-Agent Orchestration via Self-Hosted n8n (https://n8n.srv1871828.hstgr.cloud/webhook/qone-router)
  // Route Google Workspace, live Web Search, Image Gen, Voice Note Gen, PDF Reports, Polls, and Sheet Appends to Qone's direct OpenAI tool-calling engine!
  const isDirectToolQuery =
    /\b(gmail|e?mail|inbox|google\s+sheet|spreadsheet|append\s+(?:a\s+)?row|log\s+to\s+sheet|create\s+(?:a\s+)?(?:new\s+)?(?:google\s+)?(?:sheet|doc|folder)|google\s+calendar|calendar|book\s+(?:a\s+)?meeting|cancel\s+(?:the\s+)?meeting|reschedule|google\s+drive|gdrive|drive|google\s+forms?|google\s+docs?|google\s+slides?|folders?|share\s+(?:file|folder|doc|sheet)|sync\s+meet|google\s+contact|save\s+contact|connect\s+google|search\s+(?:the\s+)?web|web\s+search|research|latest\s+news|generate\s+(?:an?\s+)?image|create\s+(?:an?\s+)?(?:image|poster|graphic)|make\s+(?:an?\s+)?(?:image|poster)|generate\s+(?:a\s+)?voice\s+note|send\s+(?:me\s+)?a\s+voice\s+note|pdf\s+report|create\s+(?:a\s+)?pdf|generate\s+(?:a\s+)?pdf|table\s+(?:image|card|png)|send\s+(?:a\s+)?poll|create\s+(?:a\s+)?poll|event\s+card|whatsapp\s+event|rsvp|location\s+pin|send\s+(?:a\s+)?location|mass\s+send|batch\s+send|send\s+to\s+all|run\s+(?:my\s+)?(?:n8n\s+)?workflow|trigger\s+(?:my\s+)?(?:n8n\s+)?workflow|n8n)\b/i.test(
      cleanPrompt
    );

  if (!isDirectToolQuery) {
    const n8nRes = await callN8nMultiAgentRouter({
      prompt: cleanPrompt,
      state,
      whatsappHistory: whatsappHistoryBlock,
      workspaceContext,
    });

    if (n8nRes) {
      // HARD GUARDRAIL: If the user asked a read-only question ("How many...", "What...", "Did X reply?"),
      // NEVER let a misclassified n8n `draft_message` branch create a random approval draft!
      if (n8nRes.agent === 'draft_message' && isReadOnlyInfoQuery(cleanPrompt)) {
        // Fall through to Qone's direct read-only OpenAI answer engine below!
      } else if (n8nRes.agent === 'draft_message') {
        if (n8nRes.action === 'clarify' || !n8nRes.message) {
          // Safety net: if n8n asked "which contact?" while a recent pending draft is active and the user used him/her/it/edit phrasing, revise THAT draft!
          if (
            latestPendingForRevision &&
            /\b(him|her|them|it|this|that|draft|edit|change|instead|update|modify|rephrase|quotation|quote|price|rupees?|rs\.?|₹)\b/i.test(
              cleanPrompt
            )
          ) {
            const revResult = await reviseActivePendingDraft(latestPendingForRevision, cleanPrompt);
            if (revResult) return revResult;
          }
          return {
            reply:
              n8nRes.reply ||
              'Could you clarify which exact contact (name or phone number) you want me to message?',
            provider: 'openai',
            mutated: false,
          };
        }

        if (n8nRes.action === 'schedule_reminder') {
          const dueAtIso = (n8nRes.dueAtIso || '').trim();
          const dueLabelIst = (n8nRes.dueLabelIst || dueAtIso).trim();
          if (!dueAtIso || Number.isNaN(Date.parse(dueAtIso))) {
            return {
              reply: n8nRes.reply || 'What exact date/time (IST) should I set that reminder for?',
              provider: 'openai',
              mutated: false,
            };
          }
          const repeatMins =
            typeof n8nRes.repeatMinutes === 'number' && n8nRes.repeatMinutes >= 5
              ? Math.round(n8nRes.repeatMinutes)
              : undefined;
          const reminder: ClawReminder = {
            id: `rem-${Date.now()}`,
            kind: 'self_reminder',
            dueAtIso,
            dueLabelIst,
            repeatMinutes: repeatMins,
            message: n8nRes.message.trim(),
            status: 'scheduled',
            createdAt: now,
          };
          if (!Array.isArray(state.reminders)) state.reminders = [];
          state.reminders.unshift(reminder);
          return {
            reply:
              n8nRes.reply ||
              `⏰ *Reminder set* for *${dueLabelIst}*${repeatMins ? ` (repeating every ${repeatMins} min until you say *stop reminder*)` : ''}:\n"${reminder.message}"`,
            provider: 'openai',
            mutated: true,
          };
        }

        if (n8nRes.action === 'schedule_whatsapp') {
          if (state.settings.globalSendPolicy === 'never') {
            return {
              reply:
                'Sending is paused in Permissions. Switch Global Send Policy to "Ask before sending" to schedule outbound messages.',
              provider: 'openai',
              mutated: false,
            };
          }
          const rawTarget = (n8nRes.targetName || n8nRes.targetPhone || '').trim();
          const matchedChat = findMatchingChat(state, n8nRes.targetPhone || rawTarget);
          const savedContact = (state.contacts || []).find(
            (c) =>
              c.name.toLowerCase() === rawTarget.toLowerCase() ||
              c.name.toLowerCase().includes(rawTarget.toLowerCase()) ||
              (normalizeDigits(n8nRes.targetPhone || '').length >= 10 &&
                c.phone.endsWith(normalizeDigits(n8nRes.targetPhone || '').slice(-10)))
          );
          const digits = normalizeWhatsAppPhone(
            n8nRes.targetPhone || matchedChat?.phone || savedContact?.phone || rawTarget
          );
          const targetName =
            savedContact?.name ||
            (matchedChat?.name && !/^\+?[\d\s\-()∙•·*]+$/.test(matchedChat.name) ? matchedChat.name : '') ||
            rawTarget;
          const dueAtIso = (n8nRes.dueAtIso || '').trim();
          const dueLabelIst = (n8nRes.dueLabelIst || dueAtIso).trim();
          if (!digits || digits.length < 10 || !dueAtIso || Number.isNaN(Date.parse(dueAtIso))) {
            return {
              reply:
                n8nRes.reply ||
                `Please confirm the exact contact phone number and IST time to schedule this message for *${targetName}*.`,
              provider: 'openai',
              mutated: false,
            };
          }
          const reminder: ClawReminder = {
            id: `sched-${Date.now()}`,
            kind: 'scheduled_whatsapp',
            dueAtIso,
            dueLabelIst,
            targetName,
            targetPhone: digits,
            message: n8nRes.message.trim(),
            status: 'scheduled',
            createdAt: now,
          };
          if (!Array.isArray(state.reminders)) state.reminders = [];
          state.reminders.unshift(reminder);
          return {
            reply:
              n8nRes.reply ||
              `📅 *WhatsApp Scheduled* for *${dueLabelIst}*\n• To: *${targetName}* (+${digits})\n• Message: "${reminder.message}"`,
            provider: 'openai',
            mutated: true,
          };
        }

        if (n8nRes.action === 'draft_whatsapp') {
          if (state.settings.globalSendPolicy === 'never') {
            return {
              reply:
                'Sending is paused in Permissions. Switch Global Send Policy to "Ask before sending" to deliver outbound messages.',
              provider: 'openai',
              mutated: false,
            };
          }

          const rawTarget = (n8nRes.targetName || n8nRes.targetPhone || '').trim();
          const matchedChat = findMatchingChat(state, n8nRes.targetPhone || rawTarget);
          if (matchedChat && (matchedChat.permission === 'blocked' || matchedChat.permission === 'read_only')) {
            return {
              reply: `Guardrail: *${matchedChat.name}* is set to \`${matchedChat.permission}\` in Permissions.`,
              provider: 'openai',
              mutated: false,
            };
          }

          const savedContact = (state.contacts || []).find(
            (c) =>
              c.name.toLowerCase() === rawTarget.toLowerCase() ||
              c.name.toLowerCase().includes(rawTarget.toLowerCase()) ||
              (normalizeDigits(n8nRes.targetPhone || '').length >= 10 &&
                c.phone.endsWith(normalizeDigits(n8nRes.targetPhone || '').slice(-10)))
          );
          const digits = normalizeWhatsAppPhone(
            n8nRes.targetPhone || matchedChat?.phone || savedContact?.phone || rawTarget
          );
          const targetName =
            (savedContact?.name) ||
            (matchedChat?.name && !/^\+?[\d\s\-()∙•·*]+$/.test(matchedChat.name) ? matchedChat.name : '') ||
            rawTarget;
          if (!digits || digits.length < 7) {
            return {
              reply: `I drafted your message for *${targetName}*, but I don't have their WhatsApp phone number synced yet. Please reply with their phone number or exact saved contact name.`,
              provider: 'openai',
              mutated: false,
            };
          }

          const draft: ApprovalDraft = {
            id: `appr-${Date.now()}`,
            channel: 'whatsapp',
            targetPhone: digits,
            targetName,
            message: n8nRes.message.trim(),
            reason: `n8n Drafting Agent via ${source}`,
            source,
            status: 'pending',
            createdAt: now,
          };

          // Respect per-chat Autonomous Mode ("send to <Name> without drafts") if explicitly enabled by owner
          if (matchedChat?.sendsWithoutAsking) {
            const sendRes = await dispatchWhatsAppSend(digits, draft.message, userId);
            draft.resolvedAt = now;
            if (sendRes.ok) {
              draft.status = 'approved_sent';
              state.approvals.unshift(draft);
              return {
                reply: `⚡ Sent automatically (Autonomous Mode ON) to *${targetName}* (+${digits}):\n"${draft.message}"`,
                provider: 'openai',
                createdApproval: draft,
                mutated: true,
              };
            }
          }

          state.approvals.unshift(draft);
          return {
            reply:
              n8nRes.reply ||
              `Draft for *${targetName}* (+${digits}):\n"${draft.message}"\n\nReply *send* or react 👍 to send it.`,
            provider: 'openai',
            createdApproval: draft,
            mutated: true,
          };
        }
      }

      if (n8nRes.agent !== 'draft_message' && n8nRes.reply && n8nRes.reply.trim()) {
        return {
          reply: n8nRes.reply.trim(),
          provider: 'openai',
          mutated: false,
        };
      }
    }
  }

  // 8b. Fallback: OpenAI Tool-Calling directly inside Qone (handles Gmail/Sheets/Calendar/Drive + fallback if n8n is unreachable)
  const openaiKey = process.env.OPENAI_API_KEY || state.settings.openaiApiKey;
  if (openaiKey && (state.settings.aiProvider === 'auto' || state.settings.aiProvider === 'openai')) {
    const toolResult = await callOpenAIWithTools(state, source, openaiKey, systemPrompt, cleanPrompt);
    if (toolResult) {
      return {
        reply: toolResult.text,
        provider: 'openai',
        createdApproval: toolResult.createdApproval,
        mutated: toolResult.mutated,
      };
    }
  }

  const llmResult = await callConfiguredLlm(state, systemPrompt, cleanPrompt);
  if (llmResult) {
    return {
      reply: llmResult.text,
      provider: llmResult.provider,
      mutated: false,
    };
  }

  // Deterministic WhatsApp history fallback when no LLM key is configured
  if (matchedChats.length > 0) {
    const outLines: string[] = ['*Matching WhatsApp Messages:*'];
    for (const item of matchedChats.slice(0, 3)) {
      outLines.push(`\n*${item.chat.name}* (${item.chat.messages.length} synced msgs):`);
      for (const m of item.matchedMessages.slice(-6)) {
        const who = m.direction === 'outbound' ? 'You' : item.chat.name;
        outLines.push(`• [${formatIstTimestamp(m.timestamp)}] *${who}*: ${m.body.slice(0, 220)}`);
      }
    }
    return {
      reply: outLines.join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  return {
    reply: buildDeterministicFallbackReply(state, cleanPrompt),
    provider: 'local',
    mutated: false,
  };
}
