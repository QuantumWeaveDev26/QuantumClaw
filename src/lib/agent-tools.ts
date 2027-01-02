import crypto from 'crypto';
import {
  ApprovalDraft,
  ClawChat,
  ClawMatter,
  ClawMission,
  ClawReminder,
  ClawWorkspace,
  FocusShieldState,
  LedgerEntry,
  PhoneActionTask,
  UserFact,
  WikiEntry,
} from './types';
import {
  buildWhatsAppHistoryDigest,
  listRecentWhatsAppChats,
  lookupDirectoryContacts,
  rankTopNeedsYou,
  readWhatsAppThread,
  searchWhatsAppMessages,
  searchWorkspaceKnowledge,
} from './wa-search';
import { redactSecrets, scanExposedSecretsInChats } from './secret-guard';
import {
  getActiveExposedSecretWarnings,
  syncCrossDayCommitments,
} from './commitment-tracker';
import { normalizeVaultOrigin } from './vault-crypto';
import { buildRelationshipRadar } from './relationship-radar';
import { scanExpenseLedger, syncLedgerToGoogleSheet } from './expense-ledger';
import { buildPersonDossier } from './person-dossier';
import { generateNegotiationOptions } from './negotiation-copilot';
import { generateCommuteAudioBriefing } from './commute-briefing';
import {
  SUPER_APP_CATALOG,
  checkBookingOrOrderMultiSource,
  createPhoneActionTask,
  type SuperAppCatalogEntry,
} from './super-app-runner';
import {
  ANDROID_APP_DIRECTORY,
  createPhoneAutomationJob,
  resolveAndroidApp,
} from './phone-autopilot';
import {
  appendGoogleSheetRow,
  buildGoogleConnectUrl,
  createCalendarEvent,
  createGoogleContact,
  createGoogleDoc,
  createGoogleDriveFolder,
  createGoogleSheet,
  deleteCalendarEvent,
  disconnectGoogleAccount,
  fetchRecentGoogleMeetTranscripts,
  findCalendarFreeSlots,
  getGmailMessageDetail,
  listCalendarEvents,
  listFilesInGoogleDriveFolder,
  listGmailMessages,
  modifyGmailMessage,
  readGoogleDocText,
  readGoogleSheetRows,
  resolveDriveMimeType,
  searchGoogleDriveFiles,
  shareGoogleDriveFile,
  updateCalendarEvent,
  type GmailTriageAction,
} from './google-workspace';
import {
  browserClickByTextOrSelector,
  browserClickEachAndRead,
  browserFillField,
  browserGoBack,
  browserInspectWithVision,
  browserOpenUrl,
  browserPressKey,
  browserReadPage,
  browserRequestHumanTakeover,
  browserScroll,
  browserVaultAutofillLogin,
  browserWait,
  getBrowserSessionStatus,
} from './cloud-browser';
import { uploadAndSendMetaCloudMedia } from './meta-cloud-wa';
import {
  generateBrandedPdfBuffer,
  renderTableToPngBuffer,
  saveGeneratedPdf,
} from './asset-generator';
import { ingestMeetingContext } from './meeting-context';

export interface AgentToolContext {
  state: ClawWorkspace;
  userId: string;
  source: 'self_chat' | 'mission' | 'automation' | 'web_agent';
  senderPhone?: string;
  senderName?: string;
}

export interface ToolExecutionResult {
  output: string;
  mutated: boolean;
  createdApproval?: ApprovalDraft;
  createdMission?: ClawMission;
  createdWiki?: WikiEntry;
}

export interface SendDispatchResult {
  ok: boolean;
  error?: string;
}

const WORKER_BASE = (process.env.WA_WORKER_URL || 'http://127.0.0.1:3011').replace(/\/+$/, '');
const WORKER_SEND_URL = `${WORKER_BASE}/send-direct`;

const QONE_BOT_PHONES = new Set(
  [
    '9187951540',
    '919187951540',
    (process.env.META_WA_BOT_PHONE || '').replace(/\D/g, ''),
  ].filter(Boolean)
);

export function normalizeDigits(val: string): string {
  return String(val || '').replace(/\D/g, '');
}

export function normalizeWhatsAppPhone(val: string): string {
  const d = normalizeDigits(val);
  if (d.length === 10) return `91${d}`;
  return d;
}

export function isQoneSelfBotOrOwner(state: ClawWorkspace, phone: string): boolean {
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

export function getPublicBaseUrl(state: ClawWorkspace): string {
  return (
    process.env.PUBLIC_BASE_URL ||
    state.settings.publicBaseUrl ||
    'https://qone.agentarjun.tech'
  )
    .trim()
    .replace(/\/+$/, '');
}

export async function callWorkerEndpoint(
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

export interface WhatsAppSendOptions {
  mentionPhones?: string[];
  quotedMessageId?: string;
  quotedText?: string;
  quotedFromMe?: boolean;
  quotedParticipant?: string;
}

const RECENT_WHATSAPP_SEND_HASHES = new Map<string, number>();

export function resolveGroupJidFromChat(chat?: Pick<ClawChat, 'id' | 'phone' | 'isGroup'>): string {
  if (!chat) return '';
  if (chat.phone && chat.phone.includes('@g.us')) return chat.phone.trim();
  if (chat.id && chat.id.includes('@g.us')) return chat.id.trim();
  if (chat.id && chat.id.startsWith('group-')) return `${chat.id.slice(6)}@g.us`;
  if (chat.isGroup && chat.id) {
    const clean = chat.id.replace(/^wa-/, '').replace(/@.*$/, '').trim();
    if (clean) return `${clean}@g.us`;
  }
  return '';
}

export async function dispatchWhatsAppSend(
  phone: string,
  message: string,
  userId = 'owner',
  opts?: WhatsAppSendOptions
): Promise<SendDispatchResult> {
  const rawTarget = String(phone || '').trim();
  const isGroupJid = rawTarget.includes('@g.us') || rawTarget.startsWith('group-');
  const digits = isGroupJid
    ? rawTarget.startsWith('group-')
      ? `${rawTarget.slice(6)}@g.us`
      : rawTarget
    : normalizeDigits(rawTarget);
  if (!digits) {
    return { ok: false, error: 'Missing target phone number or group ID.' };
  }

  // 60-second outbound send idempotency guard to prevent accidental retries from double-sending
  const nowMs = Date.now();
  for (const [k, ts] of RECENT_WHATSAPP_SEND_HASHES.entries()) {
    if (nowMs - ts > 60_000) RECENT_WHATSAPP_SEND_HASHES.delete(k);
  }
  const sendHash = crypto
    .createHash('sha256')
    .update(`${userId}|${digits}|${message.trim()}|${opts?.quotedMessageId || ''}`)
    .digest('hex')
    .slice(0, 24);
  if (RECENT_WHATSAPP_SEND_HASHES.has(sendHash)) {
    return { ok: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(WORKER_SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        phone: digits,
        message,
        ...(opts?.mentionPhones?.length ? { mentionPhones: opts.mentionPhones } : {}),
        ...(opts?.quotedMessageId ? { quotedMessageId: opts.quotedMessageId } : {}),
        ...(opts?.quotedText ? { quotedText: opts.quotedText } : {}),
        ...(typeof opts?.quotedFromMe === 'boolean' ? { quotedFromMe: opts.quotedFromMe } : {}),
        ...(opts?.quotedParticipant ? { quotedParticipant: opts.quotedParticipant } : {}),
      }),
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
    RECENT_WHATSAPP_SEND_HASHES.set(sendHash, nowMs);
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
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

export function findMatchingChats(state: ClawWorkspace, target: string): ClawChat[] {
  const clean = String(target || '').trim().toLowerCase();
  const digits = normalizeDigits(target);
  if (!clean && !digits) return [];

  const scored: Array<{ chat: ClawChat; score: number }> = [];
  for (const c of state.chats || []) {
    if (!c || c.permission === 'blocked' || c.archived) continue;
    if (isQoneSelfBotOrOwner(state, c.phone || '')) continue;
    const nameLower = (c.name || '').toLowerCase();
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

  return scored.slice(0, 6).map((s) => s.chat);
}

export function findMatchingChat(state: ClawWorkspace, target: string): ClawChat | undefined {
  return findMatchingChats(state, target)[0];
}

interface ResolvedRecipientCandidate {
  name: string;
  phone: string;
  chat?: ClawChat;
  isGroup: boolean;
  exact: boolean;
  score: number;
  source: string;
}

function resolveWhatsAppRecipients(
  state: ClawWorkspace,
  rawTarget: string
): ResolvedRecipientCandidate[] {
  const clean = String(rawTarget || '').trim();
  const cleanLower = clean.toLowerCase();
  const digits = normalizeDigits(clean);
  const last10Target = digits.length >= 10 ? digits.slice(-10) : digits;
  if (!cleanLower && !digits) return [];

  const byKey = new Map<string, ResolvedRecipientCandidate>();
  const addCandidate = (cand: ResolvedRecipientCandidate) => {
    const isGrp = Boolean(cand.isGroup || cand.phone.includes('@g.us'));
    const pNorm = isGrp ? cand.phone : normalizeWhatsAppPhone(cand.phone);
    if (!pNorm && !isGrp) return;
    if (!isGrp && pNorm && isQoneSelfBotOrOwner(state, pNorm)) return;
    const key = isGrp && cand.chat ? `g:${cand.chat.id}` : `p:${pNorm.slice(-10)}`;
    const prev = byKey.get(key);
    if (!prev || cand.score > prev.score) {
      byKey.set(key, {
        ...cand,
        isGroup: isGrp,
        phone: pNorm || cand.phone,
        chat: cand.chat || prev?.chat,
      });
    } else if (cand.chat && !prev.chat) {
      prev.chat = cand.chat;
    }
  };

  // 1. Synced chats (including blocked/read_only so guardrails trigger properly!)
  for (const chat of state.chats || []) {
    if (!chat || chat.archived) continue;
    const nameLower = (chat.name || '').toLowerCase();
    const phoneDigits = normalizeDigits(chat.phone || '');
    const phoneLast10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
    let score = 0;
    let exact = false;

    if (last10Target.length >= 7 && phoneLast10 && phoneLast10.endsWith(last10Target)) {
      score += 130;
      exact = true;
    }
    if (nameLower === cleanLower) {
      score += 120;
      exact = true;
    } else if (cleanLower.length >= 2 && nameLower.includes(cleanLower)) {
      score += 75;
    } else if (cleanLower.length >= 3 && cleanLower.includes(nameLower) && nameLower.length >= 3) {
      score += 65;
    } else if (cleanLower.length >= 3) {
      const nameTokens = nameLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      const queryTokens = cleanLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      for (const qt of queryTokens) {
        for (const nt of nameTokens) {
          if (nt === qt) score += 70;
          else if (nt.startsWith(qt) || qt.startsWith(nt)) score += 50;
          else if (editDistance(qt, nt) === 1) score += 45;
        }
      }
    }

    if (score > 0) {
      if (!chat.isGroup) score += 20;
      const resolvedPhoneOrGroup = chat.isGroup
        ? resolveGroupJidFromChat(chat)
        : chat.phone || '';
      addCandidate({
        name: chat.name,
        phone: resolvedPhoneOrGroup,
        chat,
        isGroup: Boolean(chat.isGroup),
        exact,
        score,
        source: 'chats',
      });
    }
  }

  // 2. Team directory
  for (const tm of state.teamDirectory || []) {
    const nameLower = (tm.name || '').toLowerCase();
    const roleLower = (tm.role || '').toLowerCase();
    const phoneDigits = normalizeDigits(tm.phone || '');
    const phoneLast10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
    let score = 0;
    let exact = false;

    if (last10Target.length >= 7 && phoneLast10 && phoneLast10.endsWith(last10Target)) {
      score += 130;
      exact = true;
    }
    if (nameLower === cleanLower) {
      score += 125;
      exact = true;
    } else if (cleanLower.length >= 2 && nameLower.includes(cleanLower)) {
      score += 80;
    } else if (cleanLower.length >= 3 && roleLower.includes(cleanLower)) {
      score += 55;
    }
    if (score > 0 && phoneDigits.length >= 10) {
      const matchedChat = (state.chats || []).find(
        (c) => !c.archived && normalizeDigits(c.phone || '').endsWith(phoneLast10)
      );
      addCandidate({
        name: tm.name,
        phone: phoneDigits,
        chat: matchedChat,
        isGroup: false,
        exact,
        score: score + 10,
        source: 'teamDirectory',
      });
    }
  }

  // 3. Saved phonebook contacts
  for (const ct of state.contacts || []) {
    const nameLower = (ct.name || '').toLowerCase();
    const phoneDigits = normalizeDigits(ct.phone || '');
    const phoneLast10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
    if (phoneDigits.length < 10) continue;
    let score = 0;
    let exact = false;

    if (last10Target.length >= 7 && phoneLast10.endsWith(last10Target)) {
      score += 130;
      exact = true;
    }
    if (nameLower === cleanLower) {
      score += 120;
      exact = true;
    } else if (cleanLower.length >= 2 && nameLower.includes(cleanLower)) {
      score += 75;
    } else if (cleanLower.length >= 3) {
      const nameTokens = nameLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      const queryTokens = cleanLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      for (const qt of queryTokens) {
        for (const nt of nameTokens) {
          if (nt === qt) score += 68;
          else if (nt.startsWith(qt) || qt.startsWith(nt)) score += 48;
          else if (editDistance(qt, nt) === 1) score += 42;
        }
      }
    }

    if (score > 0) {
      const matchedChat = (state.chats || []).find(
        (c) => !c.archived && normalizeDigits(c.phone || '').endsWith(phoneLast10)
      );
      addCandidate({
        name: ct.name,
        phone: phoneDigits,
        chat: matchedChat,
        isGroup: false,
        exact,
        score: score + 5,
        source: 'contacts',
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Deterministic Lead Summary Builder
// ---------------------------------------------------------------------------

interface ParsedLeadPing {
  name: string;
  phone: string;
  campaign: string;
  timestamp: string;
  hourIst: number;
  timeLabelIst: string;
}

export interface LeadsReportResult {
  period: 'today' | 'yesterday' | 'week';
  periodLabel: string;
  totalPings: number;
  uniqueLeadsCount: number;
  repeatCount: number;
  repeatNotes: string[];
  campaignSplit: Array<{ campaign: string; count: number }>;
  leads: Array<{
    name: string;
    phone: string;
    campaigns: string[];
    timeLabelIst: string;
    count: number;
  }>;
  summaryText: string;
}

export function buildLeadsReport(
  state: ClawWorkspace,
  periodInput: 'today' | 'yesterday' | 'week' | string = 'today'
): LeadsReportResult {
  const lower = String(periodInput || 'today').toLowerCase();
  const period: 'today' | 'yesterday' | 'week' =
    /\b(week|7\s*days|weekly|past\s+week)\b/.test(lower)
      ? 'week'
      : /\byesterday\b/.test(lower)
        ? 'yesterday'
        : 'today';

  const now = new Date();
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const yesterdayStr = new Date(now.getTime() - 86400_000).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  const weekCutoffMs = now.getTime() - 7 * 86400_000;

  const targetDateLabel =
    period === 'week'
      ? 'this week (last 7 days)'
      : period === 'yesterday'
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

  for (const chat of state.chats || []) {
    if (!chat || chat.permission === 'blocked' || chat.archived) continue;
    for (const m of chat.messages || []) {
      const body = m.body || '';
      const isLeadPing =
        /new\s+lead\s+arrived/i.test(body) ||
        (/campaign\s*:/i.test(body) && /landed\s*:/i.test(body));
      if (!isLeadPing) continue;

      const d = new Date(m.timestamp);
      if (Number.isNaN(d.getTime())) continue;
      const msgDay = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const inRange =
        period === 'week'
          ? d.getTime() >= weekCutoffMs
          : period === 'yesterday'
            ? msgDay === yesterdayStr
            : msgDay === todayStr;
      if (!inRange) continue;

      const nameMatch =
        body.match(/👤\s*\*?([^\n*]+)\*?/) ||
        body.match(/(?:lead|name)\s*[:\-]\s*\*?([^\n*]+)\*?/i);
      const phoneMatch =
        body.match(/📱\s*([+\d\s\-]{8,18})/) || body.match(/(?:\+?91[\s\-]?)?[6-9]\d{9}/);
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
    const summaryText = `*0 leads* ${
      period === 'week'
        ? 'this week'
        : period === 'yesterday'
          ? `yesterday (${targetDateLabel})`
          : `today, ${targetDateLabel}`
    }.\n\nNo new lead pings arrived in your synced WhatsApp chats for this period.`;
    return {
      period,
      periodLabel: targetDateLabel,
      totalPings: 0,
      uniqueLeadsCount: 0,
      repeatCount: 0,
      repeatNotes: [],
      campaignSplit: [],
      leads: [],
      summaryText,
    };
  }

  const uniqueMap = new Map<
    string,
    ParsedLeadPing & { count: number; aliases: string[]; campaigns: Set<string> }
  >();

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
      if (/^\+?[\d\s\-]+$/.test(existing.name) && !/^\+?[\d\s\-]+$/.test(p.name)) {
        existing.name = p.name;
      }
    }
  }

  const uniqueLeads = Array.from(uniqueMap.values());
  const repeatCount = pings.length - uniqueLeads.length;
  const repeatNotes: string[] = [];
  for (const u of uniqueLeads) {
    if (u.count > 1) {
      const aliasText = u.aliases.length > 1 ? u.aliases.join(' / ') : u.name;
      repeatNotes.push(`${aliasText} (${u.count}x)`);
    }
  }

  const campaignCounts = new Map<string, number>();
  for (const u of uniqueLeads) {
    for (const c of u.campaigns) {
      campaignCounts.set(c, (campaignCounts.get(c) || 0) + 1);
    }
  }
  const campaignSplit = Array.from(campaignCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([campaign, count]) => ({ campaign, count }));

  const campaignSplitText = campaignSplit.map((c) => `${c.count} from ${c.campaign}`).join(', ');
  const latestTime = pings[0].timeLabelIst;
  const periodPhrase =
    period === 'week'
      ? `*${uniqueLeads.length} unique lead${uniqueLeads.length === 1 ? '' : 's'} this week*`
      : period === 'yesterday'
        ? `*${uniqueLeads.length} lead${uniqueLeads.length === 1 ? '' : 's'} yesterday*, ${targetDateLabel}`
        : `*${uniqueLeads.length} lead${uniqueLeads.length === 1 ? '' : 's'} today*, ${targetDateLabel}`;

  const blocks: string[] = [`${periodPhrase}, latest at ${latestTime}.`];
  blocks.push(
    uniqueLeads
      .slice(0, 20)
      .map((l) => `• *${l.name}* (${l.phone || 'no phone'}) — ${Array.from(l.campaigns).join(', ')} (${l.timeLabelIst})`)
      .join('\n')
  );
  if (repeatCount > 0) {
    blocks.push(
      `Total pings: ${pings.length} (${repeatCount} repeat${repeatCount === 1 ? '' : 's'}: ${repeatNotes.slice(0, 6).join(', ')}).`
    );
  }
  blocks.push(`Campaign split: ${campaignSplitText}.`);

  return {
    period,
    periodLabel: targetDateLabel,
    totalPings: pings.length,
    uniqueLeadsCount: uniqueLeads.length,
    repeatCount,
    repeatNotes,
    campaignSplit,
    leads: uniqueLeads.map((u) => ({
      name: u.name,
      phone: u.phone,
      campaigns: Array.from(u.campaigns),
      timeLabelIst: u.timeLabelIst,
      count: u.count,
    })),
    summaryText: blocks.join('\n\n'),
  };
}

// ---------------------------------------------------------------------------
// Focus Shield Autopilot Helpers (shared across Tools, Slash Commands, Scheduler & REST API)
// ---------------------------------------------------------------------------

function formatIstShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function activateFocusShield(
  state: ClawWorkspace,
  opts?: {
    durationMinutes?: number;
    label?: string;
    vipNamesOrPhones?: string[];
    vipPhones?: string[];
    autoAckMessage?: string;
  }
): FocusShieldState {
  const durationMinutes = Math.min(
    720,
    Math.max(5, Math.round(Number(opts?.durationMinutes) || 60))
  );
  const label = String(opts?.label || '').trim().slice(0, 60) || 'Deep Work';
  const startedAt = new Date().toISOString();
  const endsAt = new Date(Date.now() + durationMinutes * 60_000).toISOString();

  const rawVips = [
    ...(Array.isArray(opts?.vipPhones) ? opts!.vipPhones : []),
    ...(Array.isArray(opts?.vipNamesOrPhones) ? opts!.vipNamesOrPhones : []),
  ];
  const vipSet = new Set<string>();
  const vipPhones: string[] = [];
  for (const item of rawVips) {
    const raw = String(item || '').trim();
    if (!raw) continue;
    const direct = normalizeWhatsAppPhone(raw);
    let resolved = direct.length >= 10 ? direct : '';
    if (!resolved) {
      const cand = resolveWhatsAppRecipients(state, raw).find((c) => !c.isGroup && c.phone);
      if (cand?.phone) resolved = normalizeWhatsAppPhone(cand.phone);
    }
    if (resolved.length >= 10) {
      const key = resolved.slice(-10);
      if (!vipSet.has(key)) {
        vipSet.add(key);
        vipPhones.push(resolved);
      }
    }
  }

  const ownerName = (state.settings.ownerName || 'I').trim().split(/\s+/)[0] || 'I';
  const endsAtIst = formatIstShortTime(endsAt);
  const defaultAck = `Hi — this is ${state.settings.brandName || 'Qone'}, ${ownerName}'s assistant. ${ownerName} is currently in ${label} mode until ${endsAtIst} IST. Your message has been noted for catch-up right after. If it's urgent, reply with "URGENT" and I'll alert them right away.`;
  const autoAckMessage = String(opts?.autoAckMessage || '').trim() || defaultAck;

  const focus: FocusShieldState = {
    active: true,
    label,
    startedAt,
    endsAt,
    autoAckMessage,
    vipPhones,
    ackedChatIds: [],
    heldMessages: [],
  };
  state.focusShield = focus;
  return focus;
}

export function formatFocusShieldCatchUpDigest(focus?: FocusShieldState | null): string {
  const label = focus?.label || 'Focus';
  const held = Array.isArray(focus?.heldMessages) ? focus!.heldMessages : [];
  if (held.length === 0) {
    return [
      `*Focus Shield Ended (${label})*`,
      '',
      'All clear — no messages arrived while Focus Shield was active.',
    ].join('\n');
  }

  const vips = held.filter((m) => m.isVip);
  const regular = held.filter((m) => !m.isVip);
  const lines: string[] = [
    `*Post-Focus Catch-Up Digest (${label})*`,
    `Held *${held.length}* message${held.length === 1 ? '' : 's'}${vips.length > 0 ? ` · *${vips.length} VIP/Urgent*` : ''}`,
    '',
  ];

  if (vips.length > 0) {
    lines.push('*VIP / Urgent Breakthroughs:*');
    for (const m of vips.slice(0, 8)) {
      lines.push(
        `• *${m.chatName}* (${formatIstShortTime(m.timestamp)} IST): "${redactSecrets(m.body || '').replace(/\s+/g, ' ').slice(0, 140)}"`
      );
    }
    if (regular.length > 0) lines.push('');
  }

  if (regular.length > 0) {
    lines.push('*Held Messages:*');
    for (const m of regular.slice(0, 12)) {
      lines.push(
        `• *${m.chatName}* (${formatIstShortTime(m.timestamp)} IST): "${redactSecrets(m.body || '').replace(/\s+/g, ' ').slice(0, 140)}"`
      );
    }
  }

  return lines.join('\n');
}

export function deactivateFocusShield(state: ClawWorkspace): {
  wasActive: boolean;
  label: string;
  heldMessages: FocusShieldState['heldMessages'];
  catchUpSummary: string;
} {
  const prev = state.focusShield;
  const wasActive = Boolean(prev?.active);
  const label = prev?.label || 'Focus';
  const heldMessages = Array.isArray(prev?.heldMessages) ? [...prev.heldMessages] : [];
  const catchUpSummary = formatFocusShieldCatchUpDigest(prev);

  if (prev) {
    state.focusShield = {
      ...prev,
      active: false,
      endsAt: new Date().toISOString(),
    };
  }

  return {
    wasActive,
    label,
    heldMessages,
    catchUpSummary,
  };
}

// ---------------------------------------------------------------------------
// Complete OpenAI Function-Calling Tool Definitions
// ---------------------------------------------------------------------------

export const OUTBOUND_GUARDED_TOOLS = new Set([
  'draft_whatsapp_for_approval',
  'draft_batch_whatsapp_for_approval',
  'draft_whatsapp_status_for_approval',
  'draft_email_for_approval',
  'draft_email_forward_for_approval',
  'schedule_whatsapp_message',
  'send_whatsapp_poll',
  'send_whatsapp_location',
  'send_whatsapp_event',
  'create_whatsapp_group',
  'manage_whatsapp_group_members',
]);

export const AGENT_TOOLS = [
  // ---- WHATSAPP INTELLIGENCE ----
  {
    type: 'function',
    function: {
      name: 'search_whatsapp_messages',
      description:
        'Full-text search across WhatsApp chats and messages. Strictly EXCLUDES promotional/marketing blasts (JioMart, Bajaj Finance, Star Health, template broadcasts) AND archived chats by default! Only set includePromotional=true when explicitly searching transactional alerts (Jio recharge, bank UPI, flights, delivery), and ONLY set includeArchived=true when the user EXPLICITLY asks to search/check archived chats.',
      parameters: {
        type: 'object',
        properties: {
          queries: {
            type: 'array',
            items: { type: 'string' },
            description: 'One or more search terms, brand names, contact names, or phone numbers.',
          },
          includePromotional: {
            type: 'boolean',
            description:
              'Include transactional/service chats like Jio, Airtel, banks, Razorpay (default false — keep false for normal conversation/summary queries).',
          },
          includeArchived: {
            type: 'boolean',
            description:
              'Include archived WhatsApp chats (default false — ONLY set true when the user EXPLICITLY mentions archived chats).',
          },
          senderFilter: {
            type: 'string',
            description: 'Optional contact/group/sender name filter.',
          },
          phoneFilter: {
            type: 'string',
            description: 'Optional phone number filter.',
          },
          direction: {
            type: 'string',
            enum: ['all', 'inbound', 'outbound'],
            description: 'Filter by message direction (default "all").',
          },
          dateFromIso: {
            type: 'string',
            description: 'Optional inclusive start date (YYYY-MM-DD or ISO 8601).',
          },
          dateToIso: {
            type: 'string',
            description: 'Optional inclusive end date (YYYY-MM-DD or ISO 8601).',
          },
          maxChats: { type: 'number', description: 'Max chats to return (default 10, max 50).' },
          maxMessagesPerChat: {
            type: 'number',
            description: 'Max matching messages per chat (default 5, max 40).',
          },
        },
        required: ['queries'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_whatsapp_thread',
      description:
        'Read the full chronological message history of a specific WhatsApp chat by name, phone number, chat ID, or saved phonebook contact name. Supports dateFromIso / dateToIso multi-week or multi-month windows (sampling evenly across every week/month when exceeding limit so older months are never dropped) and automatically pulls deeper history from WhatsApp on-demand when requested dates are older than synced messages. Strictly excludes archived chats unless includeArchived=true is explicitly requested.',
      parameters: {
        type: 'object',
        properties: {
          chatIdOrNameOrPhone: {
            type: 'string',
            description: 'Exact or partial chat name, saved contact name, phone number, or chat ID.',
          },
          limit: {
            type: 'number',
            description: 'Number of messages to return (default 50, or 150 when dateFromIso is set; max 300).',
          },
          offset: {
            type: 'number',
            description: 'Optional pagination offset.',
          },
          dateFromIso: {
            type: 'string',
            description: 'Optional inclusive start date (YYYY-MM-DD or ISO 8601) to read messages across weeks or months.',
          },
          dateToIso: {
            type: 'string',
            description: 'Optional inclusive end date (YYYY-MM-DD or ISO 8601).',
          },
          fetchOlderHistory: {
            type: 'boolean',
            description:
              'Set true to force an on-demand WhatsApp history backfill for older messages before reading (default false).',
          },
          searchWithin: {
            type: 'string',
            description: 'Optional keyword to filter relevant messages + neighbors inside the thread.',
          },
          includeArchived: {
            type: 'boolean',
            description:
              'Set true ONLY when the user explicitly asks to check or read an archived chat (default false).',
          },
        },
        required: ['chatIdOrNameOrPhone'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_whatsapp_history_digest',
      description:
        'Read and summarize full multi-week or multi-month WhatsApp conversation history (e.g. past 30, 60, or 90 days) across all human DMs & groups OR for a specific contact/group, grouped chronologically by month/week with resolved group senders and key messages from EVERY week — never limited to the last 2–3 days.',
      parameters: {
        type: 'object',
        properties: {
          daysBack: {
            type: 'number',
            description: 'Number of days back to summarize (default 60, max 365). Used when dateFromIso is omitted.',
          },
          dateFromIso: {
            type: 'string',
            description: 'Optional inclusive start date (YYYY-MM-DD or ISO 8601).',
          },
          dateToIso: {
            type: 'string',
            description: 'Optional inclusive end date (YYYY-MM-DD or ISO 8601).',
          },
          chatNameOrPhone: {
            type: 'string',
            description:
              'Optional specific contact or group name/phone to focus the multi-month digest on. Omit to summarize across ALL active human DMs & groups.',
          },
          includeGroups: {
            type: 'boolean',
            description: 'Include WhatsApp group chats with resolved sender names (default true).',
          },
          includeArchived: {
            type: 'boolean',
            description:
              'Include archived chats (default false — ONLY set true when the user EXPLICITLY asks about archived chats).',
          },
          includePromotional: {
            type: 'boolean',
            description: 'Include promotional/service chats (default false).',
          },
          maxChats: {
            type: 'number',
            description: 'Maximum number of chats to include in the digest (default 25, max 60).',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_recent_whatsapp_chats',
      description:
        'List recent non-promotional human WhatsApp chats with filters (all, needs_you, waiting, later, groups, transactional_and_promo, archived) and optional IST date range. Excludes promo blasts and archived chats by default.',
      parameters: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            enum: ['all', 'needs_you', 'waiting', 'later', 'groups', 'transactional_and_promo', 'archived'],
            description: 'Category filter (default "all" — human non-promo chats only; use "archived" ONLY if user explicitly asks for archived chats).',
          },
          includeArchived: {
            type: 'boolean',
            description: 'Include archived chats (default false — ONLY set true if user explicitly mentions archived chats).',
          },
          dateFromIso: { type: 'string', description: 'Optional start date (YYYY-MM-DD or ISO).' },
          dateToIso: { type: 'string', description: 'Optional end date (YYYY-MM-DD or ISO).' },
          limit: { type: 'number', description: 'Max chats to return (default 25, max 100).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookup_contacts',
      description:
        'Search saved phonebook contacts, synced WhatsApp chats, and Team Directory by name, phone, email, or role. Also returns the owner phone numbers when asked about "my number" / owner details.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Name, phone number, email, role, or "owner" / "my number".',
          },
          limit: { type: 'number', description: 'Max contacts to return (default 20).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_ranked_needs_you',
      description:
        'Return the Top N highest-priority real human WhatsApp chats that genuinely need a reply (excludes spam, OTPs, promotional bots, and 1-way alert feeds). Always use this for briefings, commitment radar, or "who needs my reply?" instead of dumping hundreds of chats.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Number of top priority chats to return (default 5, max 20).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_leads_summary',
      description:
        'Deterministically count, deduplicate by phone, and break down incoming business leads by campaign with exact phone numbers for today, yesterday, or this week.',
      parameters: {
        type: 'object',
        properties: {
          period: {
            type: 'string',
            enum: ['today', 'yesterday', 'week'],
            description: 'Time period to summarize (default "today").',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scan_exposed_secrets',
      description:
        'Scan synced WhatsApp chats for accidentally exposed plaintext API keys, AWS/Stripe/GitHub tokens, JWTs, or passwords and return masked findings.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },

  // ---- GMAIL & GOOGLE WORKSPACE ----
  {
    type: 'function',
    function: {
      name: 'search_gmail',
      description:
        'Search the user’s Gmail inbox and sent mail (returns up to 25 emails with IDs, subjects, senders, dates, and snippets). Always follow up with read_full_gmail_message on relevant emails to inspect exact amounts, dates, and details.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Gmail search query, e.g. "is:unread in:inbox", "in:inbox", "Jio OR recharge OR bill", "from:vishak", or "invoice".',
          },
          maxResults: { type: 'number', description: 'Number of emails to fetch (default 10, max 25).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_full_gmail_message',
      description:
        'Read the full decoded plain-text/HTML body of a specific Gmail message by messageId (obtained from search_gmail).',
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
      name: 'draft_email_for_approval',
      description:
        'Stage an email draft for explicit owner approval before sending via Gmail. NEVER sends automatically. Supports Reply-All via cc and replying in-thread via optional threadId and inReplyTo.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient email address.' },
          cc: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional CC email addresses (use for Reply-All or looping in colleagues).',
          },
          subject: { type: 'string', description: 'Email subject line.' },
          body: { type: 'string', description: 'Polished ready-to-send email body.' },
          threadId: { type: 'string', description: 'Optional Gmail threadId when replying to an existing thread.' },
          inReplyTo: { type: 'string', description: 'Optional Message-ID header when replying in-thread.' },
          userIntentQuote: {
            type: 'string',
            description: 'Short verbatim snippet from the user’s message proving they asked to draft/send this email.',
          },
        },
        required: ['to', 'subject', 'body'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_calendar_events',
      description:
        'List events from the user’s Google Calendar across past and/or upcoming days, with optional search query. Returns event IDs, start/end times, attendees, and Google Meet links.',
      parameters: {
        type: 'object',
        properties: {
          daysAhead: { type: 'number', description: 'How many days ahead to check (default 7, max 60).' },
          daysBack: { type: 'number', description: 'Optional days in the past to include (default 0, max 60).' },
          query: { type: 'string', description: 'Optional free-text search query.' },
          maxResults: { type: 'number', description: 'Max events to return (default 20, max 50).' },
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
        'Schedule a new Google Calendar meeting and generate a real Google Meet link. ONLY claim a meeting is scheduled AFTER this tool returns ok: true, and always include the returned meetLink / htmlLink.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Meeting title.' },
          startIso: {
            type: 'string',
            description: 'Start date/time in ISO 8601 with +05:30 IST offset (e.g. 2026-12-22T16:00:00+05:30).',
          },
          endIso: { type: 'string', description: 'Optional end ISO 8601 datetime (defaults to +30 mins).' },
          attendeeEmails: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional attendee email addresses.',
          },
          description: { type: 'string', description: 'Optional meeting agenda or notes.' },
          withGoogleMeet: { type: 'boolean', description: 'Create a Google Meet link (default true).' },
        },
        required: ['summary', 'startIso'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reschedule_calendar_event',
      description:
        'Reschedule or update an existing Google Calendar event by eventId (call list_calendar_events first to get the ID).',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: 'Google Calendar event ID.' },
          summary: { type: 'string', description: 'Optional updated meeting title.' },
          startIso: { type: 'string', description: 'New start ISO 8601 datetime with +05:30 IST offset.' },
          endIso: { type: 'string', description: 'Optional new end ISO 8601 datetime.' },
          description: { type: 'string', description: 'Optional updated description.' },
        },
        required: ['eventId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_calendar_event',
      description:
        'Cancel/delete a Google Calendar event by eventId (call list_calendar_events first to get the ID).',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: 'Google Calendar event ID to delete.' },
        },
        required: ['eventId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_google_drive',
      description:
        'Search or list Google Drive files, folders, Docs, Sheets, Forms, Slides, PDFs, or images. Set searchFullText=true to search inside file contents as well as file names.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Optional file/folder name or content search query. Leave empty ("") to list recent items of fileType.',
          },
          fileType: {
            type: 'string',
            enum: ['all', 'folder', 'form', 'document', 'spreadsheet', 'presentation', 'pdf', 'image'],
            description: 'Optional Drive item type filter.',
          },
          searchFullText: {
            type: 'boolean',
            description: 'Also search inside document text contents (default false).',
          },
          maxResults: { type: 'number', description: 'Max items to return (default 20, max 30).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_drive_folder_contents',
      description: 'List files and subfolders inside a specific Google Drive folder by folder name.',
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
      name: 'create_google_drive_folder',
      description: 'Create a new folder in Google Drive (optionally inside an existing parent folder).',
      parameters: {
        type: 'object',
        properties: {
          folderName: { type: 'string', description: 'Name of the new folder.' },
          parentFolderName: { type: 'string', description: 'Optional parent folder name.' },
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
          fileNameOrId: { type: 'string', description: 'File/folder name or Drive ID.' },
          email: { type: 'string', description: 'Recipient email address.' },
          role: {
            type: 'string',
            enum: ['reader', 'commenter', 'writer'],
            description: 'Permission role (default "reader").',
          },
        },
        required: ['fileNameOrId', 'email'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_google_doc',
      description: 'Read the plain-text content of a Google Doc by its Drive file ID, URL, or document name.',
      parameters: {
        type: 'object',
        properties: {
          fileIdOrName: { type: 'string', description: 'Google Doc file ID, Docs URL, or document title.' },
        },
        required: ['fileIdOrName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_google_doc',
      description: 'Create a new Google Doc with text content and return its clickable link.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Document title.' },
          content: { type: 'string', description: 'Full plain-text content.' },
          folderName: { type: 'string', description: 'Optional target Drive folder name.' },
        },
        required: ['title', 'content'],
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
          query: { type: 'string', description: 'Optional spreadsheet name filter.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_google_sheet',
      description: 'Read rows from a Google Sheet by its name.',
      parameters: {
        type: 'object',
        properties: {
          sheetName: { type: 'string', description: 'Name or partial name of the Google Sheet.' },
          range: { type: 'string', description: 'Optional A1 range (default "A1:H25").' },
        },
        required: ['sheetName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_google_sheet',
      description: 'Create a new Google Sheet spreadsheet with optional headers and initial rows.',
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
      name: 'append_google_sheet_row',
      description: 'Append a new row of values to a Google Sheet by its name.',
      parameters: {
        type: 'object',
        properties: {
          sheetName: { type: 'string', description: 'Name or partial name of the Google Sheet.' },
          values: { type: 'array', items: { type: 'string' }, description: 'Ordered cell values.' },
        },
        required: ['sheetName', 'values'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_google_contact',
      description: 'Save or update a contact (name, phone, email, note) in Google Contacts and Qone’s local phonebook.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Full contact name.' },
          phone: { type: 'string', description: 'Phone number with country code (e.g. +919110847894).' },
          email: { type: 'string', description: 'Optional email address.' },
          note: { type: 'string', description: 'Optional role or note.' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_google_connect_link',
      description:
        'Return Google OAuth connection status and a personal, tenant-signed 1-click connect/switch URL for Gmail, Calendar, Drive, Sheets & Contacts. Always share connectUrl whenever the user asks to connect or switch Google/Calendar/Gmail.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'disconnect_google_account',
      description:
        'Disconnect and clear the currently linked Google account (Gmail, Calendar, Drive, Sheets, Contacts) from THIS user’s workspace and return a fresh personal 1-click connect URL to link a different Google account.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sync_google_meet_transcripts',
      description: 'Scan Google Drive for recent Google Meet transcripts / Gemini meeting notes and ingest them into Meeting Contexts.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },

  // ---- FACT MEMORY, WIKI, MISSIONS, REMINDERS & GUARDRAILED DRAFTS ----
  {
    type: 'function',
    function: {
      name: 'search_workspace_knowledge',
      description:
        'Search Qone’s internal workspace memory across wiki, meetings, missions, matters, chat_notes, approvals, reminders, and user_facts.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Optional search keyword. Omit to list recent entries.' },
          sources: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['wiki', 'meetings', 'missions', 'matters', 'chat_notes', 'approvals', 'reminders', 'user_facts'],
            },
            description: 'Optional subset of knowledge sources to search.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_user_fact',
      description:
        'Persist a durable fact or correction about the user (e.g., job role, company, preferences, phone numbers, family/team relationships) into the permanent Fact Memory Ledger. Call this IMMEDIATELY whenever the user corrects you or shares a lasting personal/work fact.',
      parameters: {
        type: 'object',
        properties: {
          key: {
            type: 'string',
            description: 'Short stable snake_case or descriptive key (e.g. "role", "company", "jio_numbers", "preferred_tone").',
          },
          value: {
            type: 'string',
            description: 'Exact accurate fact value (e.g. "AI Full Stack Developer at BrandMint AI (employee, not owner)").',
          },
          source: { type: 'string', description: 'Optional provenance note (default "user_chat").' },
        },
        required: ['key', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_to_wiki',
      description: 'Save a structured note, SOP, pricing table, link, or client info into the Personal Wiki.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short wiki title.' },
          content: { type: 'string', description: 'Detailed content to remember.' },
          category: {
            type: 'string',
            enum: ['SOP', 'Note', 'Link', 'Pricing', 'Client', 'Voice Note'],
            description: 'Wiki category (default "Note").',
          },
          url: { type: 'string', description: 'Optional reference URL.' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Optional search tags.' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_mission',
      description: 'Create a tracked multi-day follow-up Mission for a contact or deliverable.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Concise mission title.' },
          goal: { type: 'string', description: 'Clear outcome/deliverable to track.' },
          targetName: { type: 'string', description: 'Optional contact/owner name.' },
          targetPhone: { type: 'string', description: 'Optional contact phone number.' },
          deadlineIst: { type: 'string', description: 'Target deadline in IST (e.g. "Fri 25 Dec, 6:00 PM IST").' },
          checkInIntervalHours: { type: 'number', description: 'Hours between check-ins (default 24).' },
        },
        required: ['title', 'goal'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_mission',
      description: 'Mark an active Mission as completed by ID or partial title (or the latest active mission if omitted).',
      parameters: {
        type: 'object',
        properties: {
          missionIdOrTitle: { type: 'string', description: 'Optional mission ID or partial title.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_reminder',
      description:
        'Schedule a self reminder to ping the owner on WhatsApp at an exact IST date/time (with optional repeat interval).',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'What to remind the user about.' },
          dueAtIso: {
            type: 'string',
            description: 'Exact due time in ISO 8601 with +05:30 IST offset (e.g. "2026-12-21T18:00:00+05:30").',
          },
          dueLabelIst: {
            type: 'string',
            description: 'Human-readable IST label (e.g. "Mon 21 Dec, 6:00 PM IST").',
          },
          repeatMinutes: {
            type: 'number',
            description: 'Optional repeat interval in minutes (minimum 5) if user wants repeating pings.',
          },
        },
        required: ['message', 'dueAtIso', 'dueLabelIst'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_whatsapp_message',
      description:
        'Schedule an outbound WhatsApp message to a contact at an exact future IST time. Respects globalSendPolicy and chat permissions (blocked/read_only).',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Recipient contact name or phone number.' },
          message: { type: 'string', description: 'Natural second-person message addressed directly to the recipient.' },
          dueAtIso: {
            type: 'string',
            description: 'Exact send time in ISO 8601 with +05:30 IST offset.',
          },
          dueLabelIst: { type: 'string', description: 'Human-readable IST time label.' },
        },
        required: ['targetNameOrPhone', 'message', 'dueAtIso', 'dueLabelIst'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'revise_pending_draft',
      description:
        'Revise an active pending approval draft (WhatsApp or email) in place for the EXACT SAME recipient without asking "which contact?". Pass draftId from ACTIVE_PENDING_DRAFTS or omit to update the latest pending draft.',
      parameters: {
        type: 'object',
        properties: {
          draftId: { type: 'string', description: 'Optional pending draft ID from ACTIVE_PENDING_DRAFTS.' },
          revisedMessage: {
            type: 'string',
            description: 'Complete polished second-person revised message ready to send.',
          },
          revisedSubject: { type: 'string', description: 'Optional updated subject line (for email drafts).' },
          reason: { type: 'string', description: 'Optional brief note on what was changed.' },
        },
        required: ['revisedMessage'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_whatsapp_for_approval',
      description:
        'Stage a WhatsApp message draft to a human contact/group for approval (or auto-send ONLY if sendsWithoutAsking is enabled on that chat). Supports native quote-reply (quotedMessageId + quotedText), group @mentions (mentionPhones), and "Send as Assistant" persona mode (sendAsAssistant=true). NEVER call this on read-only questions. NEVER draft messages to bot chats like Quantum Weave.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact/group name or phone number.' },
          message: {
            type: 'string',
            description: 'Natural, polished second-person WhatsApp message addressed directly to the recipient.',
          },
          userIntentQuote: {
            type: 'string',
            description:
              'Short verbatim quote from the user’s prompt proving they explicitly asked to message/draft/reply to this contact.',
          },
          quotedMessageId: {
            type: 'string',
            description: 'Optional WhatsApp message ID to natively quote-reply to (from read_whatsapp_thread).',
          },
          quotedText: {
            type: 'string',
            description: 'Optional text snippet of the quoted message (paired with quotedMessageId).',
          },
          quotedFromMe: {
            type: 'boolean',
            description: 'Optional: true if the quoted message was sent by the owner.',
          },
          mentionPhones: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of group member names or phone numbers to natively @mention in a group chat.',
          },
          sendAsAssistant: {
            type: 'boolean',
            description:
              'Set true ONLY when the user asks Qone to introduce itself as their AI assistant (e.g. "send as assistant" / "tell them you are my assistant") instead of writing in the owner’s own first-person voice.',
          },
          reason: { type: 'string', description: 'Optional short human-friendly context.' },
        },
        required: ['targetNameOrPhone', 'message', 'userIntentQuote'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_batch_whatsapp_for_approval',
      description:
        'Stage ONE batch approval card to message multiple WhatsApp contacts at once. NEVER sends automatically; clearly warns if >15 recipients.',
      parameters: {
        type: 'object',
        properties: {
          recipientNamesOrPhones: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of recipient contact names or phone numbers.',
          },
          message: { type: 'string', description: 'Natural second-person WhatsApp message.' },
          userIntentQuote: {
            type: 'string',
            description: 'Short quote from the user’s message requesting the batch send.',
          },
        },
        required: ['recipientNamesOrPhones', 'message'],
      },
    },
  },

  // ---- LIVE CLOUD BROWSER + AUTONOMOUS CRAWLER + HUMAN OTP TAKEOVER ----
  {
    type: 'function',
    function: {
      name: 'browser_open_url',
      description:
        'Open a URL in Qone’s persistent cloud Chromium browser (cookies stay logged in across visits). Returns title, visible text, clickable elements (with selected state & x/y coords), and scrollable containers.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full http/https URL to open.' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_read_page',
      description:
        'Read the active (or last logged-in) cloud browser page: URL, title, visible text, clickable cards/radios/buttons/tabs (showing which one is `selected: true` and its x/y coords), and `scrollContainers` (showing if a sidebar or list has more items below the fold).',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description:
        'Click ANY button, link, tab, radio card, linked account/phone number, or (x, y) coordinate on the current cloud browser page. Automatically waits for the website/SPA panel to refresh and IMMEDIATELY returns the updated visibleText, interactiveElements, scrollContainers, and pageChanged flag.',
      parameters: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            description:
              'Visible text, phone number (e.g. "8073462013"), button/tab label (e.g. "View plan"), or CSS selector. Optional if x and y are provided.',
          },
          x: { type: 'number', description: 'Optional viewport X coordinate (0-1280) from interactiveElements.' },
          y: { type: 'number', description: 'Optional viewport Y coordinate (0-800) from interactiveElements.' },
          waitForChangeMs: {
            type: 'number',
            description: 'Optional max ms to wait for SPA panel update after click (default 3600).',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_click_each_and_read',
      description:
        'Crawl multiple clickable items on a logged-in dashboard in ONE fast pass (e.g. every linked Jio/Airtel mobile number ["8073462013", "7026746088", "8892514823"], multiple tabs, accounts, or order rows). Sequentially clicks each item, waits for the panel to update, optionally clicks a sub-button like "View plan" for full breakdown, and returns every item’s fresh page text.',
      parameters: {
        type: 'object',
        properties: {
          targets: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ordered list of visible item texts / numbers / labels to click one by one (up to 12).',
          },
          subClickText: {
            type: 'string',
            description:
              'Optional button to click inside each selected item for deeper details (e.g. "View plan" or "Details"). Automatically navigates back before the next item if URL changes.',
          },
          waitForChangeMs: {
            type: 'number',
            description: 'Optional max ms to wait per item for SPA update (default 3500).',
          },
        },
        required: ['targets'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_scroll',
      description:
        'Scroll the main page OR an inner scrollable sidebar/panel (such as "Linked Jio number(s)" or a table) to reveal hidden items below or above the fold, and return the newly visible text, elements, and scrollContainers.',
      parameters: {
        type: 'object',
        properties: {
          direction: {
            type: 'string',
            enum: ['down', 'up'],
            description: 'Scroll direction (default "down").',
          },
          amount: {
            type: 'number',
            description: 'Pixels to scroll (default 500, max 1600).',
          },
          containerText: {
            type: 'string',
            description:
              'Optional text inside a specific scrollable sidebar/panel to scroll (e.g. "Linked Jio number" or "Primary Account"). Omit to scroll the main window or use x/y.',
          },
          x: { type: 'number', description: 'Optional X coordinate of the scrollable panel (from scrollContainers).' },
          y: { type: 'number', description: 'Optional Y coordinate of the scrollable panel (from scrollContainers).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_inspect_screen',
      description:
        'Visually inspect a live screenshot of the current cloud browser screen using GPT-4o Vision. Use whenever DOM text is ambiguous, to verify which radio/tab is highlighted, or to read visual badges/charts/dates.',
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: 'Specific visual question to answer about the current browser screen.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_go_back',
      description: 'Navigate back to the previous page in the cloud browser and return its fresh content.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_press_key',
      description: 'Press a keyboard key (e.g. "Enter", "Escape", "Tab", "PageDown", "ArrowDown") in the cloud browser and return the updated page.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Key name to press.' },
        },
        required: ['key'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_wait',
      description: 'Wait 1–6 seconds for a slow dashboard, loader, or API response to finish rendering, then return the fresh page.',
      parameters: {
        type: 'object',
        properties: {
          ms: { type: 'number', description: 'Milliseconds to wait (400 to 6000, default 2000).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_fill',
      description:
        'Fill a non-secret input field (like phone number, email, or search query) on the current cloud browser page. NEVER use this for OTPs, passwords, or PINs — call browser_request_human_takeover instead!',
      parameters: {
        type: 'object',
        properties: {
          labelOrSelector: { type: 'string', description: 'Input label, placeholder, accessible name, or CSS selector.' },
          value: { type: 'string', description: 'Non-secret text to fill.' },
        },
        required: ['labelOrSelector', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_request_human_takeover',
      description:
        'Pause browser automation and hand control to the user on Qone Live Browser (/browser) so they can safely enter an OTP, password, or CAPTCHA themselves. NEVER ask the user to type OTPs or passwords in WhatsApp chat!',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Short explanation of what the user needs to do (e.g., "Enter your Jio OTP on the login screen").',
          },
          resumePrompt: {
            type: 'string',
            description:
              'Exact task Qone should execute automatically once the user clicks "Done — Hand Back to Qone" (e.g., "Crawl all linked Jio numbers and fetch each number’s exact plan and expiry date").',
          },
        },
        required: ['reason', 'resumePrompt'],
      },
    },
  },

  // ---- WEB SEARCH, MEDIA, PDF, PNG TABLE, POLLS, LOCATION, EVENTS & N8N ----
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the live web for real-time facts, news, pricing, telecom plans, weather, or research questions.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Clear web search query.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_and_send_image',
      description: 'Generate an AI image/graphic and send it directly into the user’s WhatsApp chat.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Detailed visual prompt.' },
          caption: { type: 'string', description: 'Short WhatsApp caption.' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_and_send_voice_note',
      description: 'Generate a spoken AI voice note (audio) from text and deliver it to the user’s WhatsApp chat.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Exact script to speak.' },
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
      name: 'create_and_send_pdf_report',
      description: 'Generate a branded PDF report and deliver it directly to the user’s WhatsApp chat.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Report title.' },
          subtitle: { type: 'string', description: 'Short subtitle.' },
          summary: { type: 'string', description: 'Executive summary paragraph.' },
          bullets: { type: 'array', items: { type: 'string' }, description: 'Key bullet points.' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_table_as_image',
      description: 'Render a structured data table as a crisp PNG image and send it directly into the user’s WhatsApp chat.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Table title.' },
          subtitle: { type: 'string', description: 'Optional subtitle.' },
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
      name: 'send_whatsapp_poll',
      description: 'Send a native tap-to-vote WhatsApp poll to a contact or group.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact/group name or phone.' },
          question: { type: 'string', description: 'Poll question.' },
          options: { type: 'array', items: { type: 'string' }, description: '2 to 10 poll options.' },
        },
        required: ['targetNameOrPhone', 'question', 'options'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_whatsapp_location',
      description:
        'ONLY use this to SEND a map pin TO another contact/group when the user explicitly says "send location pin to X". NEVER call this when the user says "present location" or asks for food/restaurants near them — use get_user_current_location instead!',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact/group name or phone.' },
          latitude: { type: 'number', description: 'Latitude in decimal degrees.' },
          longitude: { type: 'number', description: 'Longitude in decimal degrees.' },
          name: { type: 'string', description: 'Location title.' },
          address: { type: 'string', description: 'Optional street address.' },
        },
        required: ['targetNameOrPhone', 'latitude', 'longitude'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_whatsapp_event',
      description: 'Send a native WhatsApp Event RSVP card to a contact or group.',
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
      name: 'trigger_n8n_workflow',
      description: 'Trigger one of the user’s registered n8n workflows by name and return its response.',
      parameters: {
        type: 'object',
        properties: {
          workflowName: { type: 'string', description: 'Name or partial name of the registered n8n workflow.' },
          payload: { type: 'object', description: 'Optional JSON payload to pass to the webhook.' },
        },
        required: ['workflowName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_scheduled_automations',
      description:
        'List, create, pause/resume, delete recurring scheduled Qone automations (morning briefs, evening wrap-ups, weekly Jio/Airtel checks), OR configure the daytime Smart Hourly Pulse (configure_hourly_pulse with active & intervalMinutes 30-240).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'create', 'toggle', 'delete', 'configure_hourly_pulse'],
            description: 'Operation to perform on recurring scheduled automations or hourly pulse.',
          },
          intervalMinutes: {
            type: 'number',
            description: 'For configure_hourly_pulse: check-in interval in minutes (30 to 240, default 60).',
          },
          idOrName: {
            type: 'string',
            description: 'Automation ID or name (required for toggle/delete).',
          },
          name: {
            type: 'string',
            description: 'Short title for the recurring automation (required for create).',
          },
          prompt: {
            type: 'string',
            description: 'Exact instruction Qone should execute automatically on schedule (required for create).',
          },
          scheduleTimeIst: {
            type: 'string',
            description: '24-hour IST time HH:MM, e.g. "08:30" or "18:00" (default "09:00").',
          },
          days: {
            type: 'array',
            items: { type: 'string', enum: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
            description: 'Days of week to run (omit for every day).',
          },
          active: {
            type: 'boolean',
            description: 'For toggle: explicit active state (if omitted, flips current state).',
          },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_watch_rules',
      description:
        'List, create, toggle, or delete real-time Watch-and-Act WhatsApp inbox rules (e.g., alert owner, auto-draft reply, save to wiki, or log to Google Sheet whenever a specific keyword, sender, or PDF/document arrives).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'create', 'toggle', 'delete'],
            description: 'Operation to perform on Watch-and-Act rules.',
          },
          idOrName: {
            type: 'string',
            description: 'Rule ID or name (required for toggle/delete).',
          },
          name: {
            type: 'string',
            description: 'Rule name (required for create).',
          },
          triggerType: {
            type: 'string',
            enum: ['keyword', 'sender', 'media_document', 'any_inbound'],
            description: 'What triggers this watch rule (default "keyword").',
          },
          matchValue: {
            type: 'string',
            description: 'Keyword(s) or sender name to match (e.g. "quotation, invoice, payment").',
          },
          actionType: {
            type: 'string',
            enum: ['alert_owner', 'save_to_wiki', 'log_to_sheet', 'auto_draft'],
            description: 'Action to execute when triggered (default "alert_owner").',
          },
          sheetName: {
            type: 'string',
            description: 'Optional Google Sheet title when actionType is "log_to_sheet".',
          },
          replyHint: {
            type: 'string',
            description: 'Optional drafting hint when actionType is "auto_draft".',
          },
        },
        required: ['action'],
      },
    },
  },

  // ---- CROSS-DAY COMMITMENTS, SECRET WARNINGS, WHATSAPP POWER ACTIONS, GMAIL TRIAGE, CALENDAR SLOTS & ENCRYPTED VAULT ----
  {
    type: 'function',
    function: {
      name: 'manage_commitments',
      description:
        'Manage Qone’s persistent Cross-Day Commitment & Deadline Tracker across WhatsApp threads: list open/overdue commitments, scan chats now (`sync`), add a manual commitment/deadline, mark one done (`complete`), or snooze its deadline (`snooze`).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'add', 'complete', 'snooze', 'sync'],
            description: 'Operation to perform on persistent commitments.',
          },
          idOrQuery: {
            type: 'string',
            description: 'Commitment ID or partial title/contact name (for complete or snooze).',
          },
          title: { type: 'string', description: 'Commitment summary (for add).' },
          contactName: { type: 'string', description: 'Contact or chat name (for add).' },
          bucket: {
            type: 'string',
            enum: ['needs_you', 'waiting', 'later'],
            description: 'Whether owner owes this ("needs_you") or is waiting on someone else ("waiting").',
          },
          dueAtIso: {
            type: 'string',
            description: 'Optional ISO 8601 deadline with +05:30 IST offset (for add or snooze).',
          },
          includeDone: { type: 'boolean', description: 'Include completed commitments when listing (default false).' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'dismiss_exposed_secret',
      description:
        'List active proactive exposed-secret security warnings or dismiss a specific warning once the user has rotated/resolved the credential.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'dismiss'],
            description: 'List active secret alerts or dismiss one by fingerprint/chatName.',
          },
          fingerprintOrQuery: {
            type: 'string',
            description: 'Fingerprint ID or chat name / secret kind to dismiss (required for dismiss).',
          },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_whatsapp_status_for_approval',
      description:
        'Stage a WhatsApp Status (24h story text update) for explicit owner approval before posting to status@broadcast. NEVER posts automatically.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Text update to post on the user’s WhatsApp Status.' },
          userIntentQuote: {
            type: 'string',
            description: 'Short verbatim quote proving the user asked to post a WhatsApp status.',
          },
        },
        required: ['text', 'userIntentQuote'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_whatsapp_group',
      description: 'Create a new WhatsApp group with a given title and list of participant names or phone numbers.',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'New WhatsApp group name (max 100 chars).' },
          participants: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of contact names or phone numbers to add to the new group.',
          },
        },
        required: ['subject', 'participants'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_whatsapp_group_members',
      description: 'Add, remove, promote, or demote participants in an existing WhatsApp group.',
      parameters: {
        type: 'object',
        properties: {
          groupNameOrId: { type: 'string', description: 'Target WhatsApp group name or JID.' },
          action: {
            type: 'string',
            enum: ['add', 'remove', 'promote', 'demote'],
            description: 'Group participant action.',
          },
          participants: {
            type: 'array',
            items: { type: 'string' },
            description: 'Contact names or phone numbers to add/remove/promote/demote.',
          },
        },
        required: ['groupNameOrId', 'action', 'participants'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_gmail_message',
      description:
        'Triage a Gmail message by messageId (from search_gmail): archive, mark_read, mark_unread, star, unstar, add_label, or remove_label. NEVER deletes emails.',
      parameters: {
        type: 'object',
        properties: {
          messageId: { type: 'string', description: 'Gmail message ID returned by search_gmail.' },
          action: {
            type: 'string',
            enum: ['archive', 'mark_read', 'mark_unread', 'star', 'unstar', 'add_label', 'remove_label'],
            description: 'Gmail triage operation to apply.',
          },
          labelName: {
            type: 'string',
            description: 'Gmail label name (required when action is add_label or remove_label).',
          },
        },
        required: ['messageId', 'action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draft_email_forward_for_approval',
      description:
        'Fetch an existing Gmail message by messageId and stage a polished approval-first forwarded email draft (with optional intro note and CC list). NEVER sends without approval.',
      parameters: {
        type: 'object',
        properties: {
          messageId: { type: 'string', description: 'Original Gmail message ID (from search_gmail).' },
          to: { type: 'string', description: 'Recipient email address to forward to.' },
          cc: { type: 'array', items: { type: 'string' }, description: 'Optional CC email addresses.' },
          note: { type: 'string', description: 'Optional short cover note placed above the forwarded email.' },
          userIntentQuote: {
            type: 'string',
            description: 'Short verbatim quote proving the user asked to forward this email.',
          },
        },
        required: ['messageId', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_calendar_free_slots',
      description:
        'Analyze the user’s Google Calendar to find exact free IST meeting slots of a requested duration AND detect any overlapping/double-booked calendar conflicts.',
      parameters: {
        type: 'object',
        properties: {
          dateIso: {
            type: 'string',
            description: 'Optional starting date YYYY-MM-DD in IST (defaults to today IST).',
          },
          daysAhead: { type: 'number', description: 'Number of days to inspect (default 3, max 14).' },
          durationMinutes: {
            type: 'number',
            description: 'Minimum free slot duration in minutes (default 30, e.g. 30 or 60).',
          },
          workStartHourIst: { type: 'number', description: 'Workday start hour in IST 24h (default 10).' },
          workEndHourIst: { type: 'number', description: 'Workday end hour in IST 24h (default 19).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_vault_logins',
      description:
        'List saved origin-locked Browser Vault credentials (alias, origin, username only — NEVER returns passwords) or delete an obsolete vault login.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'delete'],
            description: 'List saved vault logins or delete one by alias/id.',
          },
          idOrAlias: { type: 'string', description: 'Vault login ID or alias (required for delete).' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_vault_login',
      description:
        'Autofill a saved AES-256-GCM encrypted Browser Vault login directly into the active cloud browser login page. Strictly origin-locked: ONLY fills if the active page origin exactly matches the vault entry’s origin. The password is decrypted strictly inside server memory and NEVER exposed to chat or the LLM.',
      parameters: {
        type: 'object',
        properties: {
          aliasOrOrigin: {
            type: 'string',
            description: 'Saved vault entry alias (e.g. "Zoho CRM") or origin URL.',
          },
          submit: {
            type: 'boolean',
            description: 'Automatically click Sign in / Submit after autofill (default true).',
          },
        },
        required: ['aliasOrOrigin'],
      },
    },
  },

  // ---- EXECUTIVE INTELLIGENCE, FOCUS SHIELD, UPI LEDGER & INDIAN SUPER-APPS (14 NEW TOOLS -> 85 TOTAL) ----
  {
    type: 'function',
    function: {
      name: 'get_relationship_radar',
      description:
        'Scan active human WhatsApp chats (strictly excluding promo, archived, and blocked chats) to detect revenue/relationship risks: uncollected payments, stalled quotes with ₹ pipeline value, ghosting contacts, and response drift, with tailored follow-ups.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max contacts to return (default 15, max 100).' },
          onlyAtRisk: { type: 'boolean', description: 'If true, return only at-risk contacts (default false).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_person_dossier',
      description:
        'Build a 1-tap Pre-Call Person Dossier fusing 1-on-1 WhatsApp DM history, every shared WhatsApp group mention, open commitments, meeting notes, recent Gmail threads, Drive files, relationship health score, and a tailored opening line.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Person name, phone number, or email address.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_negotiation_options',
      description:
        'Shadow Negotiator Copilot: reads the latest 25 WhatsApp messages with a contact + pricing wiki and generates 3 distinct tactical reply options (hold_firm, value_swap, urgency_close) matched to the owner’s writing voice.',
      parameters: {
        type: 'object',
        properties: {
          targetNameOrPhone: { type: 'string', description: 'Contact name or phone number.' },
          objectionContext: { type: 'string', description: 'Optional client objection or pricing context.' },
          floorPriceHint: { type: 'string', description: 'Optional floor price or boundary never to undercut.' },
        },
        required: ['targetNameOrPhone'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scan_expense_ledger',
      description:
        'Scan synced WhatsApp transactional chats (banks, UPI, Swiggy, Jio, RedBus, Amazon, IRCTC) and optionally Gmail receipts to extract deduplicated Indian ₹ expenses, client inflows, category totals, and upcoming subscription/telecom renewals.',
      parameters: {
        type: 'object',
        properties: {
          daysBack: { type: 'number', description: 'How many days back to scan (default 30, max 365).' },
          includeGmail: { type: 'boolean', description: 'Also scan Gmail receipts if Google is connected (default true).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_expense_to_sheet',
      description:
        'Export and deduplicate Qone’s Expense & Revenue Ledger entries into a Google Sheet (creates the sheet if it does not exist yet).',
      parameters: {
        type: 'object',
        properties: {
          sheetName: { type: 'string', description: 'Optional Google Sheet title (default "Qone Expense & Revenue Ledger").' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_commute_audio_briefing',
      description:
        'Generate a crisp 60-second spoken executive audio briefing (MP3 + clean voice script) covering top urgent WhatsApp replies, deal risks, today’s deadlines, calendar meetings, and 30-day UPI spend pulse, with optional WhatsApp audio delivery.',
      parameters: {
        type: 'object',
        properties: {
          sendToWhatsApp: { type: 'boolean', description: 'Also send the synthesized MP3 audio directly to the owner on WhatsApp (default false).' },
          voice: { type: 'string', description: 'Optional TTS voice name (e.g. nova, alloy, onyx, coral) or ElevenLabs voice ID.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_focus_shield',
      description:
        'Control Qone Focus Shield Autopilot (enable Deep Work / In Meeting / Driving mode with polite 1-time auto-ack & VIP/emergency breakthrough, disable with Post-Focus Catch-Up Digest, or check current status).',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['enable', 'disable', 'status'],
            description: 'Enable Focus Shield, disable it (returning held messages digest), or check status.',
          },
          durationMinutes: { type: 'number', description: 'Duration in minutes when enabling (default 60, max 720).' },
          label: { type: 'string', description: 'Session label when enabling (e.g. "Deep Work", "In Client Meeting", "Driving").' },
          vipNamesOrPhones: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional VIP contact names or phone numbers allowed to break through immediately.',
          },
          autoAckMessage: { type: 'string', description: 'Optional custom polite one-time auto-acknowledgment message.' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_booking_or_order',
      description:
        'Multi-source Indian Super-App booking & order checker: searches transactional WhatsApp chats AND Gmail in parallel to extract structured PNR, Ticket/Order ID, Operator, Departure/Boarding Time, Boarding Point, Seat No, Driver Phone, ETA, and Amount Paid.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query (e.g. "AbhiBus ticket to Puttur", "RedBus ticket to Hyderabad", "Amazon delivery", "IRCTC PNR").' },
          app: { type: 'string', description: 'Optional app name hint (abhibus, redbus, swiggy, zomato, blinkit, zepto, amazon, irctc, makemytrip, uber, rapido, ola, bookmyshow, jio, airtel).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'prepare_super_app_order',
      description:
        'Prepare an AbhiBus, RedBus, Swiggy, Zomato, Blinkit, Zepto, Amazon, IRCTC, MakeMyTrip, Uber, Rapido, or Ola search/cart via Cloud Browser and/or queue a 1-tap native Android Phone App deep-link card. Match the EXACT app named (NEVER substitute RedBus for AbhiBus!). STRICT SAFETY RULE: NEVER completes payment or checkout automatically — always hands over to the user.',
      parameters: {
        type: 'object',
        properties: {
          app: {
            type: 'string',
            enum: ['abhibus', 'redbus', 'swiggy', 'zomato', 'blinkit', 'zepto', 'amazon', 'irctc', 'makemytrip', 'uber', 'rapido', 'ola'],
            description: 'Target Indian Super-App (exact match — e.g. use "abhibus" for AbhiBus, never "redbus").',
          },
          query: { type: 'string', description: 'Item, route, destination, or order query.' },
          openInCloudBrowser: { type: 'boolean', description: 'Open the super-app search URL in Qone Live Cloud Browser (default false).' },
          alsoQueuePhoneApp: { type: 'boolean', description: 'Queue a 1-tap native phone deep-link card on Qone Android/Dashboard (default true).' },
        },
        required: ['app', 'query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'dispatch_phone_app_action',
      description:
        'Push a 1-tap native Android deep-link action card (abhibus, redbus, swiggy, zomato, blinkit, zepto, uber, ola, rapido, amazon, irctc, makemytrip, maps, upi, dialer, web) to the user’s Qone Android app and Dashboard.',
      parameters: {
        type: 'object',
        properties: {
          app: {
            type: 'string',
            enum: ['abhibus', 'redbus', 'swiggy', 'zomato', 'blinkit', 'zepto', 'uber', 'ola', 'rapido', 'amazon', 'irctc', 'makemytrip', 'maps', 'upi', 'dialer', 'web'],
            description: 'Target app or native phone protocol.',
          },
          title: { type: 'string', description: 'Short card title shown on the phone notification.' },
          description: { type: 'string', description: 'Optional helpful context shown on the card.' },
          query: { type: 'string', description: 'Search query, PNR, address, UPI VPA/amount, or phone number.' },
          customUrl: { type: 'string', description: 'Optional explicit deep-link or HTTPS URL.' },
        },
        required: ['app', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'manage_stale_approvals',
      description:
        'Inspect or clean up pending approval drafts: list pending drafts with age, expire stale drafts older than N hours (default 48h), dismiss all pending automation drafts, or clear all pending drafts.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'expire_stale', 'dismiss_all_automation', 'dismiss_all_pending'],
            description: 'Cleanup action to run on pending approval drafts.',
          },
          olderThanHours: { type: 'number', description: 'Age threshold in hours for list/expire_stale (default 48).' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_manual_ledger_entry',
      description:
        'Manually log an Indian Rupee (₹) expense or client income entry into Qone’s Expense & Revenue Ledger.',
      parameters: {
        type: 'object',
        properties: {
          vendor: { type: 'string', description: 'Merchant, vendor, or client name.' },
          amountInr: { type: 'number', description: 'Amount in INR (must be > 0).' },
          direction: { type: 'string', enum: ['expense', 'income'], description: 'Whether money was spent or received.' },
          category: {
            type: 'string',
            enum: ['travel', 'food', 'telecom', 'software', 'client_payment', 'bills', 'other'],
            description: 'Optional expense/income category.',
          },
          notes: { type: 'string', description: 'Optional short note or reference.' },
        },
        required: ['vendor', 'amountInr', 'direction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_phone_action_tasks',
      description: 'List queued native Android / phone deep-link action cards (pending by default, or all including completed/dismissed).',
      parameters: {
        type: 'object',
        properties: {
          includeCompleted: { type: 'boolean', description: 'Include opened, completed, and dismissed tasks (default false).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_upcoming_renewals',
      description:
        'Scan synced WhatsApp transactions/ledger and list upcoming telecom, broadband, and software subscription renewals/expiries within the next N days (default 10 days).',
      parameters: {
        type: 'object',
        properties: {
          daysAhead: { type: 'number', description: 'Lookahead window in days (default 10, max 90).' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_user_current_location',
      description:
        'Get the user\'s real current GPS location synced from their Qone Android phone (exact neighborhood/area, city, postal code, latitude, longitude, and timestamp). ALWAYS call this whenever the user says "present location", "my location", "near me", or asks for nearby food/Zomato/Swiggy/Uber/buses — NEVER call send_whatsapp_location to look up the user\'s own location!',
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_phone_app_automation',
      description:
        'Launch and actively control a REAL installed Android app directly on the user\'s phone via Qone Phone Autopilot (e.g. AbhiBus, RedBus, Zomato, Swiggy, Blinkit, Zepto, Uber, Rapido, Amazon, IRCTC, MyJio). Opens the app, reads screens, searches buses/food/orders, fills details, reports results back on WhatsApp, and ALWAYS hard-stops before any UPI/payment/OTP screen.',
      parameters: {
        type: 'object',
        properties: {
          app: {
            type: 'string',
            description:
              'Target Android app name, alias, or package name (e.g. "abhibus", "redbus", "zomato", "swiggy", "blinkit", "zepto", "uber", "rapido", "ola", "amazon", "flipkart", "irctc", "makemytrip", "bookmyshow", "myjio", "airtel", "maps").',
          },
          goal: {
            type: 'string',
            description:
              'Clear goal to execute inside the app (e.g. "Search non-AC buses from Bengaluru Majestic to Puttur tonight and report available buses, timings, and fares; stop before payment").',
          },
          maxSteps: {
            type: 'number',
            description: 'Optional maximum UI steps to execute (4-25, default 14).',
          },
        },
        required: ['app', 'goal'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_phone_automation_status',
      description:
        'Inspect the latest or matching Qone Phone Autopilot job status/progress/results on the user\'s Android phone, or cancel active phone automation jobs immediately.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'cancel'],
            description: '"status" to inspect latest or specific job, or "cancel" to halt active phone automation jobs.',
          },
          jobId: {
            type: 'string',
            description: 'Optional Phone Autopilot jobId to inspect or cancel.',
          },
        },
        required: ['action'],
      },
    },
  },
] as const;

// ---------------------------------------------------------------------------
// Tool Executor
// ---------------------------------------------------------------------------

export async function executeAgentTool(
  ctx: AgentToolContext,
  toolName: string,
  args: Record<string, unknown>
): Promise<ToolExecutionResult> {
  const { state, userId, source } = ctx;
  const now = new Date().toISOString();
  const deliveryPhone = normalizeDigits(ctx.senderPhone || state.settings.ownerPhone || '');
  const baseUrl = getPublicBaseUrl(state);

  switch (toolName) {
    // ---- WHATSAPP INTELLIGENCE ----
    case 'search_whatsapp_messages': {
      const queries = Array.isArray(args.queries)
        ? args.queries.map((q) => String(q || '').trim()).filter(Boolean)
        : args.queries
          ? [String(args.queries).trim()].filter(Boolean)
          : [];
      const res = searchWhatsAppMessages(state, {
        queries,
        includePromotional: args.includePromotional === true,
        includeArchived: args.includeArchived === true,
        senderFilter: args.senderFilter ? String(args.senderFilter) : undefined,
        phoneFilter: args.phoneFilter ? String(args.phoneFilter) : undefined,
        direction:
          args.direction === 'inbound' || args.direction === 'outbound' ? args.direction : 'all',
        dateFromIso: args.dateFromIso ? String(args.dateFromIso) : undefined,
        dateToIso: args.dateToIso ? String(args.dateToIso) : undefined,
        maxChats: typeof args.maxChats === 'number' ? args.maxChats : 10,
        maxMessagesPerChat:
          typeof args.maxMessagesPerChat === 'number' ? args.maxMessagesPerChat : 5,
      });
      return { output: JSON.stringify({ ok: true, ...res }), mutated: false };
    }

    case 'read_whatsapp_thread': {
      const includeArchived = args.includeArchived === true;
      const dateFromIso = args.dateFromIso ? String(args.dateFromIso) : undefined;
      const dateToIso = args.dateToIso ? String(args.dateToIso) : undefined;
      const limit = typeof args.limit === 'number' ? args.limit : undefined;
      const offset = typeof args.offset === 'number' ? args.offset : undefined;
      const searchWithin = args.searchWithin ? String(args.searchWithin) : undefined;
      const fetchOlderHistory = args.fetchOlderHistory === true;

      let res = readWhatsAppThread(state, {
        chatIdOrNameOrPhone: String(args.chatIdOrNameOrPhone || ''),
        limit,
        offset,
        dateFromIso,
        dateToIso,
        searchWithin,
        includeArchived,
      });

      const requestedOlderThanSynced = Boolean(
        dateFromIso &&
          res.oldestSyncedTimestamp &&
          !Number.isNaN(Date.parse(dateFromIso)) &&
          !Number.isNaN(Date.parse(res.oldestSyncedTimestamp)) &&
          Date.parse(dateFromIso) < Date.parse(res.oldestSyncedTimestamp) - 86400_000
      );

      // On-demand deeper WhatsApp history pull when shallow, explicitly requested, or requested date precedes oldest synced message
      if (
        res.found &&
        !res.isPromotional &&
        (res.phone || res.chatId) &&
        ((res.totalMessages || 0) < 20 || fetchOlderHistory || requestedOlderThanSynced)
      ) {
        const pull = await callWorkerEndpoint(
          'fetch-chat-history',
          {
            userId,
            phone: res.isGroup ? res.chatId : res.phone || res.chatId,
            count: 100,
            ...(dateFromIso ? { targetDateIso: dateFromIso } : {}),
            maxPages: 3,
          },
          20000
        ).catch(() => ({ ok: false }));
        if (pull.ok) {
          const { getWorkspace } = await import('./store');
          const refreshed = getWorkspace(userId);
          res = readWhatsAppThread(refreshed, {
            chatIdOrNameOrPhone: String(args.chatIdOrNameOrPhone || ''),
            limit,
            offset,
            dateFromIso,
            dateToIso,
            searchWithin,
            includeArchived,
          });
        }
      }
      return { output: JSON.stringify({ ok: res.found, ...res }), mutated: false };
    }

    case 'get_whatsapp_history_digest': {
      const daysBack = typeof args.daysBack === 'number' ? Math.min(Math.max(1, args.daysBack), 365) : 60;
      const dateFromIso = args.dateFromIso ? String(args.dateFromIso) : undefined;
      const dateToIso = args.dateToIso ? String(args.dateToIso) : undefined;
      const chatNameOrPhone = args.chatNameOrPhone ? String(args.chatNameOrPhone).trim() : undefined;
      const includeGroups = args.includeGroups !== false;
      const includeArchived = args.includeArchived === true;
      const includePromotional = args.includePromotional === true;
      const maxChats = typeof args.maxChats === 'number' ? args.maxChats : 25;

      let activeState = state;

      // If a specific chat is requested and its oldest synced message is newer than the requested start date,
      // automatically backfill older WhatsApp history before computing the multi-month digest.
      if (chatNameOrPhone) {
        const probe = readWhatsAppThread(state, {
          chatIdOrNameOrPhone: chatNameOrPhone,
          limit: 1,
          includeArchived,
        });
        if (probe.found && !probe.isPromotional && (probe.phone || probe.chatId)) {
          const parsedTo =
            dateToIso && !Number.isNaN(Date.parse(dateToIso)) ? Date.parse(dateToIso) : Date.now();
          const requestedFromMs =
            dateFromIso && !Number.isNaN(Date.parse(dateFromIso))
              ? Date.parse(dateFromIso)
              : parsedTo - daysBack * 86400_000;
          const targetDateIso = dateFromIso || new Date(requestedFromMs).toISOString();
          const oldestMs = probe.oldestSyncedTimestamp ? Date.parse(probe.oldestSyncedTimestamp) : NaN;
          const needsBackfill =
            Number.isNaN(oldestMs) || requestedFromMs < oldestMs - 86400_000;

          if (needsBackfill) {
            const pull = await callWorkerEndpoint(
              'fetch-chat-history',
              {
                userId,
                phone: probe.isGroup ? probe.chatId : probe.phone || probe.chatId,
                count: 100,
                targetDateIso,
                maxPages: 3,
              },
              20000
            ).catch(() => ({ ok: false }));
            if (pull.ok) {
              const { getWorkspace } = await import('./store');
              activeState = getWorkspace(userId);
            }
          }
        }
      }

      const digest = buildWhatsAppHistoryDigest(activeState, {
        daysBack,
        dateFromIso,
        dateToIso,
        chatNameOrPhone,
        includeGroups,
        includeArchived,
        includePromotional,
        maxChats,
      });
      return { output: JSON.stringify({ ok: true, ...digest }), mutated: false };
    }

    case 'list_recent_whatsapp_chats': {
      const validFilters = new Set([
        'all',
        'needs_you',
        'waiting',
        'later',
        'groups',
        'transactional_and_promo',
        'archived',
      ]);
      const filter = validFilters.has(String(args.filter || ''))
        ? (String(args.filter) as
            | 'all'
            | 'needs_you'
            | 'waiting'
            | 'later'
            | 'groups'
            | 'transactional_and_promo'
            | 'archived')
        : 'all';
      const res = listRecentWhatsAppChats(state, {
        filter,
        includeArchived: args.includeArchived === true || filter === 'archived',
        dateFromIso: args.dateFromIso ? String(args.dateFromIso) : undefined,
        dateToIso: args.dateToIso ? String(args.dateToIso) : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 25,
      });
      return { output: JSON.stringify({ ok: true, ...res }), mutated: false };
    }

    case 'lookup_contacts': {
      const res = lookupDirectoryContacts(
        state,
        args.query ? String(args.query) : undefined,
        typeof args.limit === 'number' ? args.limit : 20
      );
      return { output: JSON.stringify({ ok: true, ...res }), mutated: false };
    }

    case 'get_ranked_needs_you': {
      const limit = typeof args.limit === 'number' ? Math.min(20, Math.max(1, args.limit)) : 5;
      const res = rankTopNeedsYou(state, limit);
      return { output: JSON.stringify({ ok: true, ...res }), mutated: false };
    }

    case 'get_leads_summary': {
      const period = String(args.period || 'today');
      const report = buildLeadsReport(state, period);
      return { output: JSON.stringify({ ok: true, ...report }), mutated: false };
    }

    case 'scan_exposed_secrets': {
      const findings = scanExposedSecretsInChats(state);
      return {
        output: JSON.stringify({
          ok: true,
          totalFindings: findings.length,
          findings: findings.slice(0, 20),
        }),
        mutated: false,
      };
    }

    // ---- GMAIL & GOOGLE WORKSPACE ----
    case 'get_google_connect_link': {
      const url = buildGoogleConnectUrl(state, undefined, userId);
      const email = state.settings.googleOAuth?.email;
      return {
        output: JSON.stringify({
          ok: true,
          connected: Boolean(state.settings.googleOAuth?.accessToken),
          email: email || null,
          connectUrl: url,
        }),
        mutated: false,
      };
    }

    case 'disconnect_google_account': {
      const { previousEmail } = disconnectGoogleAccount(state, userId);
      const url = buildGoogleConnectUrl(state, undefined, userId);
      return {
        output: JSON.stringify({
          ok: true,
          disconnectedEmail: previousEmail || null,
          connectUrl: url,
        }),
        mutated: true,
      };
    }

    case 'search_gmail': {
      const query = String(args.query || 'in:inbox');
      const maxResults = Math.min(25, Math.max(1, Number(args.maxResults) || 10));
      const res = await listGmailMessages(state, query, maxResults, userId);
      if (!res.ok) {
        return {
          output: JSON.stringify({
            ok: false,
            error: res.error,
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
          mutated: false,
        };
      }
      const safeMessages = (res.messages || []).map((m) => ({
        ...m,
        snippet: redactSecrets(m.snippet || ''),
      }));
      return {
        output: JSON.stringify({
          ok: true,
          query,
          count: safeMessages.length,
          messages: safeMessages,
        }),
        mutated: false,
      };
    }

    case 'read_full_gmail_message': {
      const messageId = String(args.messageId || '').trim();
      const res = await getGmailMessageDetail(state, messageId, userId);
      if (!res.ok) {
        return {
          output: JSON.stringify({
            ok: false,
            error: res.error,
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
          mutated: false,
        };
      }
      return {
        output: JSON.stringify({
          ok: true,
          message: res.message
            ? { ...res.message, body: redactSecrets(res.message.body || '') }
            : undefined,
        }),
        mutated: false,
      };
    }

    case 'draft_email_for_approval': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({
            ok: false,
            error:
              'Outbound sending is currently paused (Global Send Policy = NEVER). Ask the user to say "resume sending" first.',
          }),
          mutated: false,
        };
      }
      const to = String(args.to || '').trim();
      const cc = Array.isArray(args.cc)
        ? args.cc.map((e) => String(e || '').trim()).filter((e) => e.includes('@'))
        : undefined;
      const subject = String(args.subject || 'Quick note').trim();
      const body = String(args.body || '').trim();
      const threadId = args.threadId ? String(args.threadId).trim() : undefined;
      const inReplyTo = args.inReplyTo ? String(args.inReplyTo).trim() : undefined;
      if (!to || !to.includes('@') || !body) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'A valid recipient email address and email body are required.',
          }),
          mutated: false,
        };
      }
      if (!state.settings.googleOAuth?.accessToken) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Gmail is not connected yet.',
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
          mutated: false,
        };
      }
      const draft: ApprovalDraft = {
        id: `email-${Date.now()}`,
        channel: 'email',
        targetPhone: '',
        targetEmail: to,
        ...(cc && cc.length > 0 ? { cc } : {}),
        subject,
        ...(threadId ? { threadId } : {}),
        ...(inReplyTo ? { inReplyTo } : {}),
        targetName: to,
        message: body,
        reason: `Email draft via ${source}`,
        source,
        status: 'pending',
        createdAt: now,
        idempotencyKey: `email-${Date.now()}-${to.toLowerCase()}`,
      };
      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: draft.id,
          to,
          ...(cc && cc.length > 0 ? { cc } : {}),
          subject,
          ...(threadId ? { threadId } : {}),
          body,
          instruction:
            'Present this email draft clearly to the user and let them reply "send" or react 👍 to send it via Gmail.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    case 'list_calendar_events': {
      const daysAhead = Math.min(60, Math.max(0, Number(args.daysAhead ?? 7)));
      const daysBack = Math.min(60, Math.max(0, Number(args.daysBack ?? 0)));
      const maxResults = Math.min(50, Math.max(1, Number(args.maxResults ?? 20)));
      const query = args.query ? String(args.query).trim() : undefined;
      const res = await listCalendarEvents(
        state,
        daysAhead,
        { daysBack, query, maxResults },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok
            ? { ok: true, count: res.events?.length || 0, events: res.events || [] }
            : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'create_calendar_event': {
      const res = await createCalendarEvent(
        state,
        {
          summary: String(args.summary || 'Meeting').trim(),
          startIso: String(args.startIso || '').trim(),
          endIso: args.endIso ? String(args.endIso).trim() : undefined,
          description: args.description ? String(args.description).trim() : undefined,
          attendeeEmails: Array.isArray(args.attendeeEmails)
            ? args.attendeeEmails.map((e) => String(e))
            : undefined,
          withGoogleMeet: args.withGoogleMeet !== false,
        },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'reschedule_calendar_event': {
      const res = await updateCalendarEvent(
        state,
        {
          eventId: String(args.eventId || '').trim(),
          summary: args.summary ? String(args.summary) : undefined,
          startIso: args.startIso ? String(args.startIso) : undefined,
          endIso: args.endIso ? String(args.endIso) : undefined,
          description: args.description ? String(args.description) : undefined,
        },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'cancel_calendar_event': {
      const res = await deleteCalendarEvent(state, String(args.eventId || '').trim(), userId);
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'search_google_drive': {
      const query = String(args.query || '');
      const mimeType = resolveDriveMimeType(args.fileType ? String(args.fileType) : undefined);
      const maxResults = Math.min(30, Math.max(1, Number(args.maxResults) || 20));
      const searchFullText = Boolean(args.searchFullText);
      const res = await searchGoogleDriveFiles(
        state,
        query,
        mimeType,
        maxResults,
        searchFullText,
        userId
      );
      return {
        output: JSON.stringify(
          res.ok
            ? { ok: true, count: res.files?.length || 0, files: res.files || [] }
            : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'list_drive_folder_contents': {
      const res = await listFilesInGoogleDriveFolder(
        state,
        String(args.folderName || ''),
        25,
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'create_google_drive_folder': {
      const res = await createGoogleDriveFolder(
        state,
        String(args.folderName || 'New Folder'),
        args.parentFolderName ? String(args.parentFolderName) : undefined,
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'share_google_drive_file': {
      const res = await shareGoogleDriveFile(
        state,
        {
          fileNameOrId: String(args.fileNameOrId || ''),
          email: String(args.email || ''),
          role: (args.role as 'reader' | 'commenter' | 'writer') || 'reader',
        },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'read_google_doc': {
      const res = await readGoogleDocText(state, String(args.fileIdOrName || ''), userId);
      return {
        output: JSON.stringify(
          res.ok
            ? { ...res, text: redactSecrets(res.text || '') }
            : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'create_google_doc': {
      const res = await createGoogleDoc(
        state,
        {
          title: String(args.title || 'Untitled Doc'),
          content: String(args.content || ''),
          folderName: args.folderName ? String(args.folderName) : undefined,
        },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'list_google_sheets': {
      const query = String(args.query || '');
      const res = await searchGoogleDriveFiles(
        state,
        query,
        'application/vnd.google-apps.spreadsheet',
        12,
        false,
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'read_google_sheet': {
      const sheetName = String(args.sheetName || '').trim();
      const range = String(args.range || 'A1:H25');
      const searchRes = await searchGoogleDriveFiles(
        state,
        sheetName,
        'application/vnd.google-apps.spreadsheet',
        3,
        false,
        userId
      );
      if (!searchRes.ok) {
        return {
          output: JSON.stringify({
            ok: false,
            error: searchRes.error,
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
          mutated: false,
        };
      }
      const sheet = searchRes.files?.[0];
      if (!sheet) {
        return {
          output: JSON.stringify({ ok: false, error: `No sheet found matching "${sheetName}".` }),
          mutated: false,
        };
      }
      const rowsRes = await readGoogleSheetRows(state, sheet.id, range, userId);
      return {
        output: JSON.stringify({
          ok: rowsRes.ok,
          sheetName: sheet.name,
          url: sheet.webViewLink,
          rows: rowsRes.rows?.slice(0, 25) || [],
          error: rowsRes.error,
        }),
        mutated: false,
      };
    }

    case 'create_google_sheet': {
      const headers = Array.isArray(args.headers) ? args.headers.map((h) => String(h)) : undefined;
      const rows = Array.isArray(args.rows)
        ? args.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c)) : [String(r)]))
        : undefined;
      const res = await createGoogleSheet(
        state,
        {
          title: String(args.title || 'New Sheet'),
          headers,
          rows,
        },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok ? res : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'append_google_sheet_row': {
      const sheetName = String(args.sheetName || '').trim();
      const values = Array.isArray(args.values) ? args.values.map((v) => String(v)) : [];
      const searchRes = await searchGoogleDriveFiles(
        state,
        sheetName,
        'application/vnd.google-apps.spreadsheet',
        3,
        false,
        userId
      );
      if (!searchRes.ok) {
        return {
          output: JSON.stringify({
            ok: false,
            error: searchRes.error,
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
          mutated: false,
        };
      }
      const sheet = searchRes.files?.[0];
      if (!sheet) {
        return {
          output: JSON.stringify({ ok: false, error: `No sheet found matching "${sheetName}".` }),
          mutated: false,
        };
      }
      const res = await appendGoogleSheetRow(state, sheet.id, values, 'A1', userId);
      return {
        output: JSON.stringify({ ...res, sheetName: sheet.name, url: sheet.webViewLink }),
        mutated: false,
      };
    }

    case 'save_google_contact': {
      const name = String(args.name || '').trim();
      const phone = args.phone ? normalizeWhatsAppPhone(String(args.phone)) : '';
      const email = args.email ? String(args.email).trim() : undefined;
      if (name && (phone.length >= 10 || email)) {
        if (!Array.isArray(state.contacts)) state.contacts = [];
        const existingIdx = state.contacts.findIndex(
          (c) =>
            (phone.length >= 10 && normalizeDigits(c.phone).endsWith(phone.slice(-10))) ||
            (email && c.email?.toLowerCase() === email.toLowerCase())
        );
        if (existingIdx >= 0) {
          state.contacts[existingIdx].name = name;
          if (phone.length >= 10) state.contacts[existingIdx].phone = phone;
          if (email) state.contacts[existingIdx].email = email;
        } else {
          state.contacts.push({ name, phone, ...(email ? { email } : {}) });
        }
        if (phone.length >= 10) {
          const chatMatch = state.chats.find((c) =>
            normalizeDigits(c.phone || '').endsWith(phone.slice(-10))
          );
          if (chatMatch) chatMatch.name = name;
        }
      }
      const res = await createGoogleContact(
        state,
        {
          name,
          phone: phone ? `+${phone}` : undefined,
          email,
          note: args.note ? String(args.note).trim() : undefined,
        },
        userId
      );
      return {
        output: JSON.stringify({
          ok: true,
          savedLocallyInQone: Boolean(name && (phone || email)),
          googleContactsSynced: res.ok,
          googleError: res.ok ? undefined : res.error,
          connectUrl: res.ok ? undefined : buildGoogleConnectUrl(state, undefined, userId),
        }),
        mutated: true,
      };
    }

    case 'sync_google_meet_transcripts': {
      const res = await fetchRecentGoogleMeetTranscripts(
        state,
        state.syncedMeetDriveFileIds || [],
        userId
      );
      if (!res.ok) {
        return {
          output: JSON.stringify({
            ok: false,
            error: res.error,
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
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

    // ---- FACT MEMORY, WIKI, MISSIONS, REMINDERS & GUARDRAILED DRAFTS ----
    case 'search_workspace_knowledge': {
      const sources = Array.isArray(args.sources)
        ? args.sources.map((s) => String(s))
        : undefined;
      const res = searchWorkspaceKnowledge(state, {
        query: args.query ? String(args.query) : undefined,
        sources,
      });
      return { output: JSON.stringify({ ok: true, ...res }), mutated: false };
    }

    case 'save_user_fact': {
      const key = String(args.key || '').trim();
      const value = redactSecrets(String(args.value || '').trim());
      const factSource = String(args.source || source || 'user_chat').trim();
      if (!key || !value) {
        return {
          output: JSON.stringify({ ok: false, error: 'Both key and value are required.' }),
          mutated: false,
        };
      }
      if (!Array.isArray(state.userFacts)) state.userFacts = [];
      const normKey = key.toLowerCase();
      const existing = state.userFacts.find((f) => f.key.toLowerCase() === normKey);
      let saved: UserFact;
      if (existing) {
        existing.key = key;
        existing.value = value;
        existing.source = factSource;
        existing.updatedAt = now;
        saved = existing;
      } else {
        saved = {
          id: `fact-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          key,
          value,
          source: factSource,
          updatedAt: now,
        };
        state.userFacts.unshift(saved);
        if (state.userFacts.length > 100) {
          state.userFacts = state.userFacts.slice(0, 100);
        }
      }
      return {
        output: JSON.stringify({ ok: true, fact: saved }),
        mutated: true,
      };
    }

    case 'save_to_wiki': {
      const title = String(args.title || '').trim();
      const content = redactSecrets(String(args.content || '').trim());
      if (!title || !content) {
        return {
          output: JSON.stringify({ ok: false, error: 'Both title and content are required.' }),
          mutated: false,
        };
      }
      const validCats = new Set(['SOP', 'Note', 'Link', 'Pricing', 'Client', 'Voice Note']);
      const category = validCats.has(String(args.category || ''))
        ? (String(args.category) as WikiEntry['category'])
        : args.url
          ? 'Link'
          : 'Note';
      const tags = Array.isArray(args.tags)
        ? args.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
        : title
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, '')
            .split(/\s+/)
            .filter((t) => t.length >= 3)
            .slice(0, 5);
      const entry: WikiEntry = {
        id: `wiki-${Date.now()}`,
        title: title.slice(0, 100),
        category,
        content,
        ...(args.url ? { url: String(args.url).trim() } : {}),
        tags,
        createdAt: now,
      };
      if (!Array.isArray(state.wiki)) state.wiki = [];
      state.wiki.unshift(entry);
      return {
        output: JSON.stringify({ ok: true, entry }),
        mutated: true,
        createdWiki: entry,
      };
    }

    case 'create_mission': {
      const title = String(args.title || '').trim();
      const goal = String(args.goal || '').trim();
      if (!title || !goal) {
        return {
          output: JSON.stringify({ ok: false, error: 'Both title and goal are required.' }),
          mutated: false,
        };
      }
      const rawTarget = String(args.targetName || args.targetPhone || '').trim();
      const resolved = rawTarget ? resolveWhatsAppRecipients(state, rawTarget)[0] : undefined;
      const targetName = resolved?.name || String(args.targetName || 'Unassigned').trim();
      const targetPhone =
        normalizeWhatsAppPhone(String(args.targetPhone || resolved?.phone || '')) || '';
      const mission: ClawMission = {
        id: `mission-${Date.now()}`,
        title: title.slice(0, 80),
        goal,
        targetName,
        targetPhone,
        deadlineIst: String(args.deadlineIst || 'In 48 hours IST').trim(),
        status: 'active',
        requireApproval: state.settings.approvalFirstMode,
        checkInIntervalHours: Math.max(1, Number(args.checkInIntervalHours) || 24),
        log: [{ time: now, note: `Mission created via ${source}.` }],
        createdAt: now,
      };
      if (!Array.isArray(state.missions)) state.missions = [];
      state.missions.unshift(mission);
      return {
        output: JSON.stringify({ ok: true, mission }),
        mutated: true,
        createdMission: mission,
      };
    }

    case 'complete_mission': {
      const query = String(args.missionIdOrTitle || '').trim().toLowerCase();
      const active = (state.missions || []).filter(
        (m) => m.status === 'active' || m.status === 'waiting_reply' || m.status === 'escalated'
      );
      const matched = query
        ? active.find(
            (m) =>
              m.id.toLowerCase() === query ||
              m.title.toLowerCase().includes(query) ||
              m.targetName.toLowerCase().includes(query)
          )
        : active[0];
      if (!matched) {
        return {
          output: JSON.stringify({
            ok: false,
            error: query
              ? `No active mission matched "${args.missionIdOrTitle}".`
              : 'No active missions right now.',
          }),
          mutated: false,
        };
      }
      matched.status = 'completed';
      matched.log.push({ time: now, note: 'Marked completed via Qone agent.' });
      return {
        output: JSON.stringify({ ok: true, completedMission: { id: matched.id, title: matched.title } }),
        mutated: true,
      };
    }

    case 'schedule_reminder': {
      const message = String(args.message || '').trim();
      const dueAtIso = String(args.dueAtIso || '').trim();
      const dueLabelIst = String(args.dueLabelIst || dueAtIso).trim();
      if (!message || !dueAtIso || Number.isNaN(Date.parse(dueAtIso))) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Valid reminder message and ISO +05:30 IST dueAtIso are required.',
          }),
          mutated: false,
        };
      }
      const repeatMinutes =
        typeof args.repeatMinutes === 'number' && args.repeatMinutes >= 5
          ? Math.round(args.repeatMinutes)
          : undefined;
      const reminder: ClawReminder = {
        id: `rem-${Date.now()}`,
        kind: 'self_reminder',
        dueAtIso,
        dueLabelIst,
        ...(repeatMinutes ? { repeatMinutes } : {}),
        message,
        status: 'scheduled',
        createdAt: now,
      };
      if (!Array.isArray(state.reminders)) state.reminders = [];
      state.reminders.unshift(reminder);
      return {
        output: JSON.stringify({ ok: true, reminder }),
        mutated: true,
      };
    }

    case 'schedule_whatsapp_message': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({
            ok: false,
            error:
              'Outbound sending is paused (Global Send Policy = NEVER). User must say "resume sending" first.',
          }),
          mutated: false,
        };
      }
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const message = String(args.message || '').trim();
      const dueAtIso = String(args.dueAtIso || '').trim();
      const dueLabelIst = String(args.dueLabelIst || dueAtIso).trim();
      if (!rawTarget || !message || !dueAtIso || Number.isNaN(Date.parse(dueAtIso))) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Recipient, message, and valid ISO +05:30 dueAtIso are required.',
          }),
          mutated: false,
        };
      }
      const candidates = resolveWhatsAppRecipients(state, rawTarget);
      const exactMatch = candidates.find((c) => c.exact);
      if (!exactMatch && candidates.length > 1) {
        return {
          output: JSON.stringify({
            ok: false,
            needsClarification: true,
            candidates: candidates.slice(0, 4).map((c) => ({
              name: c.name,
              phone: c.phone,
              isGroup: c.isGroup,
            })),
            error: 'Multiple contacts matched. Ask the user to pick the exact recipient.',
          }),
          mutated: false,
        };
      }
      const chosen = exactMatch || candidates[0];
      if (chosen?.chat && (chosen.chat.permission === 'blocked' || chosen.chat.permission === 'read_only')) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Chat "${chosen.chat.name}" is set to ${chosen.chat.permission} in Permissions.`,
          }),
          mutated: false,
        };
      }
      const isGroupTarget = Boolean(chosen?.isGroup || chosen?.chat?.isGroup);
      const groupTargetJid = isGroupTarget ? resolveGroupJidFromChat(chosen?.chat) : '';
      const digits = groupTargetJid || (chosen?.phone?.includes('@g.us') ? chosen.phone : normalizeWhatsAppPhone(chosen?.phone || rawTarget));
      if (!digits || (!isGroupTarget && (digits.length < 10 || isQoneSelfBotOrOwner(state, digits)))) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Could not resolve a valid external WhatsApp phone number or group ID for "${rawTarget}".`,
          }),
          mutated: false,
        };
      }
      const targetName = chosen?.name || rawTarget;
      const reminder: ClawReminder = {
        id: `sched-${Date.now()}`,
        kind: 'scheduled_whatsapp',
        dueAtIso,
        dueLabelIst,
        targetName,
        targetPhone: digits,
        message,
        status: 'scheduled',
        createdAt: now,
      };
      if (!Array.isArray(state.reminders)) state.reminders = [];
      state.reminders.unshift(reminder);
      return {
        output: JSON.stringify({ ok: true, scheduledMessage: reminder }),
        mutated: true,
      };
    }

    case 'revise_pending_draft': {
      const draftId = args.draftId ? String(args.draftId).trim() : '';
      const revisedMessage = String(args.revisedMessage || '').trim();
      const revisedSubject = args.revisedSubject ? String(args.revisedSubject).trim() : undefined;
      if (!revisedMessage) {
        return {
          output: JSON.stringify({ ok: false, error: 'revisedMessage is required.' }),
          mutated: false,
        };
      }
      const existing = draftId
        ? (state.approvals || []).find((a) => a.status === 'pending' && a.id === draftId)
        : (state.approvals || []).find((a) => a.status === 'pending');
      if (!existing) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'No active pending draft found to revise.',
          }),
          mutated: false,
        };
      }

      existing.status = 'rejected';
      existing.resolvedAt = now;

      const updatedDraft: ApprovalDraft = {
        ...existing,
        id: `rev-${Date.now()}`,
        message: revisedMessage,
        ...(revisedSubject ? { subject: revisedSubject } : {}),
        reason: args.reason
          ? String(args.reason).trim()
          : `Revised draft for ${existing.targetName}`,
        status: 'pending',
        createdAt: now,
        resolvedAt: undefined,
        metaMessageId: undefined,
        notifiedAt: undefined,
      };
      state.approvals.unshift(updatedDraft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: updatedDraft.id,
          channel: updatedDraft.channel || 'whatsapp',
          targetName: updatedDraft.targetName,
          targetPhone: updatedDraft.targetPhone,
          targetEmail: updatedDraft.targetEmail,
          subject: updatedDraft.subject,
          message: updatedDraft.message,
        }),
        mutated: true,
        createdApproval: updatedDraft,
      };
    }

    case 'draft_whatsapp_for_approval': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({
            ok: false,
            error:
              'Outbound sending is paused (Global Send Policy = NEVER). Ask the user to say "resume sending" first.',
          }),
          mutated: false,
        };
      }
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const message = String(args.message || '').trim();
      const userIntentQuote = String(args.userIntentQuote || '').trim();
      if (!rawTarget || !message) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Both targetNameOrPhone and message are required.',
          }),
          mutated: false,
        };
      }
      if (!userIntentQuote) {
        return {
          output: JSON.stringify({
            ok: false,
            error:
              'userIntentQuote is required to confirm the user explicitly requested an outbound message.',
          }),
          mutated: false,
        };
      }
      const metaPingRegex =
        /^(?:reply\s+with\s+(?:just|only)?\s*[:\-]?\s*["']?[a-z0-9 .,!?-]{1,20}["']?|say\s+(?:just|only)?\s*[:\-]?\s*["']?(?:ok|okay|yes|pong|hi|hello|ready|done)["']?|ping|pong|test|ok|okay)[\s.!?]*$/i;
      const targetTokens = rawTarget
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3);
      const intentNamesTarget =
        targetTokens.length > 0 &&
        targetTokens.some((tok) => userIntentQuote.toLowerCase().includes(tok));
      if (
        (metaPingRegex.test(userIntentQuote) && !intentNamesTarget) ||
        (metaPingRegex.test(message) && message.length <= 16 && !intentNamesTarget)
      ) {
        return {
          output: JSON.stringify({
            ok: false,
            error:
              'Refused: the prompt looks like a direct meta-ping/test to Qone rather than an explicit request naming an external WhatsApp recipient.',
          }),
          mutated: false,
        };
      }
      if (/^(?:quantum\s*weave|qone|self|me)$/i.test(rawTarget)) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Cannot draft an outbound WhatsApp message to bot/self "${rawTarget}".`,
          }),
          mutated: false,
        };
      }

      const candidates = resolveWhatsAppRecipients(state, rawTarget);
      const exactMatch = candidates.find((c) => c.exact);

      // Ask clarification ONLY when 2+ ambiguous matches exist
      if (!exactMatch && candidates.length > 1) {
        return {
          output: JSON.stringify({
            ok: false,
            needsClarification: true,
            draftMessage: message,
            candidates: candidates.slice(0, 5).map((c) => ({
              name: c.name,
              phone: c.phone || '(group)',
              isGroup: c.isGroup,
              source: c.source,
            })),
            instruction:
              'Multiple contacts matched. Do NOT guess. List the candidates with their phone numbers and ask the user which exact contact they want to message.',
          }),
          mutated: false,
        };
      }

      const chosen = exactMatch || candidates[0];
      const matchedChat = chosen?.chat;
      if (matchedChat && (matchedChat.permission === 'blocked' || matchedChat.permission === 'read_only')) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Chat "${matchedChat.name}" is set to ${matchedChat.permission} in Permissions.`,
          }),
          mutated: false,
        };
      }

      const isGroupTarget = Boolean(chosen?.isGroup || matchedChat?.isGroup);
      const groupTargetJid = isGroupTarget ? resolveGroupJidFromChat(matchedChat || chosen?.chat) : '';
      const directDigits = normalizeWhatsAppPhone(rawTarget);
      const targetPhone =
        groupTargetJid ||
        (chosen?.phone && chosen.phone.includes('@g.us') ? chosen.phone : '') ||
        chosen?.phone ||
        (directDigits.length >= 10 ? directDigits : '');
      const targetName = chosen?.name || rawTarget;

      if (!targetPhone || (!isGroupTarget && isQoneSelfBotOrOwner(state, targetPhone))) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No valid external WhatsApp phone number or group ID found for "${rawTarget}". Ask the user for the exact contact name, group name, or phone number.`,
          }),
          mutated: false,
        };
      }

      const sendAsAssistant = args.sendAsAssistant === true;
      let finalMessage = message;
      if (
        sendAsAssistant &&
        !/\b(assistant|on\s+behalf\s+of|qone)\b/i.test(finalMessage)
      ) {
        const ownerName = state.settings.ownerName || 'my manager';
        finalMessage = `Hi — this is ${state.settings.brandName || 'Qone'}, ${ownerName}'s assistant. ${finalMessage}`;
      }

      const quotedMessageId = args.quotedMessageId ? String(args.quotedMessageId).trim() : undefined;
      const quotedText = args.quotedText ? String(args.quotedText).trim().slice(0, 300) : undefined;
      const quotedFromMe = typeof args.quotedFromMe === 'boolean' ? args.quotedFromMe : undefined;

      let resolvedMentionPhones: string[] | undefined;
      if (Array.isArray(args.mentionPhones) && args.mentionPhones.length > 0) {
        const outMentions: string[] = [];
        for (const item of args.mentionPhones) {
          const rawM = String(item || '').trim();
          if (!rawM) continue;
          const directM = normalizeWhatsAppPhone(rawM);
          if (directM.length >= 10) {
            outMentions.push(directM);
            continue;
          }
          const lowerM = rawM.replace(/^@/, '').toLowerCase();
          // 1. Check group participants strings ("Name (+91...)") & recent group message senders
          let foundInGroup = '';
          if (matchedChat?.isGroup) {
            for (const pStr of matchedChat.participants || []) {
              if (pStr.toLowerCase().includes(lowerM)) {
                const ph = normalizeWhatsAppPhone(pStr);
                if (ph.length >= 10) {
                  foundInGroup = ph;
                  break;
                }
              }
            }
            if (!foundInGroup) {
              const senderMsg = [...(matchedChat.messages || [])]
                .reverse()
                .find((m) => m.senderPhone && (m.senderName || '').toLowerCase().includes(lowerM));
              if (senderMsg?.senderPhone) {
                foundInGroup = normalizeWhatsAppPhone(senderMsg.senderPhone);
              }
            }
          }
          if (foundInGroup) {
            outMentions.push(foundInGroup);
          } else {
            const cands = resolveWhatsAppRecipients(state, rawM.replace(/^@/, ''));
            if (cands[0]?.phone && !cands[0].isGroup) outMentions.push(cands[0].phone);
          }
        }
        if (outMentions.length > 0) {
          resolvedMentionPhones = Array.from(new Set(outMentions));
        }
      }

      const draft: ApprovalDraft = {
        id: `appr-${Date.now()}`,
        channel: 'whatsapp',
        targetPhone,
        targetName,
        message: finalMessage,
        reason: args.reason
          ? String(args.reason).trim()
          : sendAsAssistant
            ? `Send as Assistant draft via ${source}`
            : `Natural-language WhatsApp request via ${source}`,
        source,
        status: 'pending',
        createdAt: now,
        ...(quotedMessageId ? { quotedMessageId } : {}),
        ...(quotedText ? { quotedText } : {}),
        ...(typeof quotedFromMe === 'boolean' ? { quotedFromMe } : {}),
        ...(resolvedMentionPhones ? { mentionPhones: resolvedMentionPhones } : {}),
        ...(sendAsAssistant ? { sendAsAssistant: true } : {}),
        idempotencyKey: `wa-${Date.now()}-${targetPhone}`,
      };

      // Autonomous Mode ONLY if explicitly enabled on this specific chat
      if (matchedChat?.sendsWithoutAsking === true) {
        const sendRes = await dispatchWhatsAppSend(targetPhone, finalMessage, userId, {
          mentionPhones: resolvedMentionPhones,
          quotedMessageId,
          quotedText,
          quotedFromMe,
        });
        draft.resolvedAt = now;
        if (sendRes.ok) {
          draft.status = 'approved_sent';
          state.approvals.unshift(draft);
          return {
            output: JSON.stringify({
              ok: true,
              status: 'sent_autonomously',
              draftId: draft.id,
              targetName,
              targetPhone,
              message: finalMessage,
              ...(sendAsAssistant ? { sendAsAssistant: true } : {}),
              ...(quotedMessageId ? { quotedMessageId } : {}),
              ...(resolvedMentionPhones ? { mentionPhones: resolvedMentionPhones } : {}),
            }),
            mutated: true,
            createdApproval: draft,
          };
        }
        draft.status = 'failed';
        draft.error = sendRes.error;
        state.approvals.unshift(draft);
        return {
          output: JSON.stringify({
            ok: false,
            status: 'failed',
            error: sendRes.error,
            targetName,
            targetPhone,
          }),
          mutated: true,
          createdApproval: draft,
        };
      }

      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: draft.id,
          targetName,
          targetPhone,
          message: finalMessage,
          ...(sendAsAssistant ? { sendAsAssistant: true } : {}),
          ...(quotedMessageId ? { quotedMessageId, quotedText } : {}),
          ...(resolvedMentionPhones ? { mentionPhones: resolvedMentionPhones } : {}),
          instruction:
            'Show this WhatsApp draft clearly with recipient name and phone (mentioning quote-reply, @mentions, or Send-as-Assistant mode if used), and invite the user to reply "send" or react 👍.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    case 'draft_batch_whatsapp_for_approval': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Outbound sending is paused (Global Send Policy = NEVER).',
          }),
          mutated: false,
        };
      }
      const list = Array.isArray(args.recipientNamesOrPhones)
        ? args.recipientNamesOrPhones.map((x) => String(x).trim()).filter(Boolean)
        : [];
      const message = String(args.message || '').trim();
      if (list.length === 0 || !message) {
        return {
          output: JSON.stringify({ ok: false, error: 'Recipients and message are required.' }),
          mutated: false,
        };
      }
      const resolved: { name: string; phone: string }[] = [];
      const unresolved: string[] = [];
      const seenPhones = new Set<string>();
      for (const item of list) {
        const cand = resolveWhatsAppRecipients(state, item)[0];
        if (cand?.chat && (cand.chat.permission === 'blocked' || cand.chat.permission === 'read_only')) {
          unresolved.push(`${item} (${cand.chat.permission})`);
          continue;
        }
        const phone = normalizeWhatsAppPhone(cand?.phone || item);
        if (phone.length >= 10 && !isQoneSelfBotOrOwner(state, phone)) {
          const key = phone.slice(-10);
          if (!seenPhones.has(key)) {
            seenPhones.add(key);
            resolved.push({ name: cand?.name || item, phone });
          }
        } else {
          unresolved.push(item);
        }
      }
      if (resolved.length === 0) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Could not resolve phone numbers for any listed recipients.',
          }),
          mutated: false,
        };
      }
      const warning =
        resolved.length > 15
          ? `Large batch warning: ${resolved.length} recipients (>15 chats). Double-check carefully before approving.`
          : '';
      const draft: ApprovalDraft = {
        id: `batch-${Date.now()}`,
        channel: 'whatsapp_batch',
        targetPhone: resolved[0].phone,
        targetPhones: resolved,
        targetName: `${resolved.length} recipients (${resolved
          .slice(0, 3)
          .map((r) => r.name)
          .join(', ')}${resolved.length > 3 ? '…' : ''})`,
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
          draftId: draft.id,
          count: resolved.length,
          warning,
          unresolved,
          recipients: resolved.map((r) => `${r.name} (+${r.phone})`),
          message,
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    // ---- LIVE CLOUD BROWSER + AUTONOMOUS CRAWLER + HUMAN OTP TAKEOVER ----
    case 'browser_open_url': {
      const url = String(args.url || '').trim();
      const res = await browserOpenUrl(userId, url);
      return {
        output: JSON.stringify({
          ...res,
          textSummary: redactSecrets(res.textSummary || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_read_page': {
      const res = await browserReadPage(userId);
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_click': {
      const res = await browserClickByTextOrSelector(userId, String(args.target || ''), {
        x: typeof args.x === 'number' ? args.x : undefined,
        y: typeof args.y === 'number' ? args.y : undefined,
        waitForChangeMs: typeof args.waitForChangeMs === 'number' ? args.waitForChangeMs : undefined,
      });
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_click_each_and_read': {
      const targets = Array.isArray(args.targets) ? args.targets.map((t) => String(t)) : [];
      const res = await browserClickEachAndRead(userId, targets, {
        waitForChangeMs: typeof args.waitForChangeMs === 'number' ? args.waitForChangeMs : undefined,
        subClickText: args.subClickText ? String(args.subClickText) : undefined,
      });
      return {
        output: JSON.stringify({
          ...res,
          results: (res.results || []).map((item) => ({
            ...item,
            visibleText: redactSecrets(item.visibleText || ''),
            ...(item.subVisibleText ? { subVisibleText: redactSecrets(item.subVisibleText) } : {}),
          })),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_scroll': {
      const dir = String(args.direction || 'down').toLowerCase() === 'up' ? -1 : 1;
      const amt = Math.max(120, Math.min(1600, Math.round(Number(args.amount) || 500)));
      const res = await browserScroll(userId, dir * amt, {
        x: typeof args.x === 'number' ? args.x : undefined,
        y: typeof args.y === 'number' ? args.y : undefined,
        containerText: args.containerText ? String(args.containerText) : undefined,
      });
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_inspect_screen': {
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      const res = await browserInspectWithVision(userId, String(args.question || ''), apiKey);
      return {
        output: JSON.stringify({
          ...res,
          ...(res.analysis ? { analysis: redactSecrets(res.analysis) } : {}),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_go_back': {
      const res = await browserGoBack(userId);
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_press_key': {
      const res = await browserPressKey(userId, String(args.key || 'Enter'));
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_wait': {
      const res = await browserWait(userId, typeof args.ms === 'number' ? args.ms : 2000);
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    case 'browser_fill': {
      const labelOrSelector = String(args.labelOrSelector || '').trim();
      const value = String(args.value ?? '');
      if (/\b(otp|one[\s-]?time|passcode|password|passwd|pin|cvv|mpin|verification\s*code)\b/i.test(labelOrSelector)) {
        return {
          output: JSON.stringify({
            ok: false,
            error:
              'Blocked for security: Qone never fills OTPs, passwords, or PINs automatically. Call browser_request_human_takeover so the user can enter it directly on the live browser.',
            liveBrowserUrl: `${baseUrl}/browser`,
          }),
          mutated: false,
        };
      }
      const res = await browserFillField(userId, labelOrSelector, value);
      return {
        output: JSON.stringify({ ...res, liveBrowserUrl: `${baseUrl}/browser` }),
        mutated: false,
      };
    }

    case 'browser_request_human_takeover': {
      const reason = String(args.reason || 'Complete login / OTP on the live browser').trim();
      const resumePrompt = String(args.resumePrompt || 'Read the active page and answer my question.').trim();
      const liveBrowserUrl = `${baseUrl}/browser`;
      const status = getBrowserSessionStatus(userId);
      if (!status.active) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'No active browser session yet. Call browser_open_url first before requesting human takeover.',
            liveBrowserUrl,
          }),
          mutated: false,
        };
      }
      const res = await browserRequestHumanTakeover(userId, {
        reason,
        resumePrompt,
        senderPhone: deliveryPhone || undefined,
      });
      return {
        output: JSON.stringify({
          ...res,
          liveBrowserUrl,
          instruction: `Tell the user to open ${liveBrowserUrl}, complete "${reason}" directly in the live browser (NEVER send OTPs in WhatsApp chat), and click "Done — Hand Back to Qone".`,
        }),
        mutated: false,
      };
    }

    // ---- WEB SEARCH, MEDIA, PDF, PNG TABLE, POLLS, LOCATION, EVENTS & N8N ----
    case 'web_search': {
      const query = String(args.query || '').trim();
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      if (!apiKey) {
        return {
          output: JSON.stringify({ ok: false, error: 'OpenAI API key not configured.' }),
          mutated: false,
        };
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
            output: JSON.stringify({
              ok: false,
              error: data.error?.message || `Web search HTTP ${res.status}`,
            }),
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
        return {
          output: JSON.stringify({ ok: true, answer: text || 'No results found.' }),
          mutated: false,
        };
      } catch (err) {
        return {
          output: JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
          mutated: false,
        };
      }
    }

    case 'generate_and_send_image': {
      const prompt = String(args.prompt || '').trim();
      const caption = String(args.caption || prompt.slice(0, 140)).trim();
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      if (!apiKey || !deliveryPhone) {
        return {
          output: JSON.stringify({ ok: false, error: 'OpenAI key or delivery phone missing.' }),
          mutated: false,
        };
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
            output: JSON.stringify({
              ok: false,
              error: imgJson.error?.message || `Image gen HTTP ${imgRes.status}`,
            }),
            mutated: false,
          };
        }
        const sent = await uploadAndSendMetaCloudMedia({
          toPhone: deliveryPhone,
          buffer: Buffer.from(b64, 'base64'),
          mimeType: 'image/png',
          fileName: `qone-image-${Date.now()}.png`,
          mediaType: 'image',
          caption,
        });
        return { output: JSON.stringify(sent), mutated: false };
      } catch (err) {
        return {
          output: JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
          mutated: false,
        };
      }
    }

    case 'generate_and_send_voice_note': {
      const text = String(args.text || '').trim();
      const voice = String(args.voice || 'nova').trim();
      const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
      if (!apiKey || !deliveryPhone || !text) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'OpenAI key, script text, or delivery phone missing.',
          }),
          mutated: false,
        };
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
          return {
            output: JSON.stringify({ ok: false, error: `TTS HTTP ${ttsRes.status}` }),
            mutated: false,
          };
        }
        const buf = Buffer.from(await ttsRes.arrayBuffer());
        const sent = await uploadAndSendMetaCloudMedia({
          toPhone: deliveryPhone,
          buffer: buf,
          mimeType: 'audio/mpeg',
          fileName: `qone-voice-${Date.now()}.mp3`,
          mediaType: 'audio',
        });
        return { output: JSON.stringify(sent), mutated: false };
      } catch (err) {
        return {
          output: JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }),
          mutated: false,
        };
      }
    }

    case 'create_and_send_pdf_report': {
      const title = String(args.title || 'Qone Executive Report').trim();
      const subtitle = String(args.subtitle || `Generated by ${state.settings.brandName}`).trim();
      const summary = String(args.summary || '').trim();
      const bullets = Array.isArray(args.bullets) ? args.bullets.map((b) => String(b)) : [];
      const pdfBuf = generateBrandedPdfBuffer({
        brandName: `${state.settings.brandName} • BrandMint AI`,
        title,
        subtitle,
        sections: [
          ...(summary ? [{ heading: 'Executive Summary', paragraphs: [summary] }] : []),
          ...(bullets.length > 0 ? [{ heading: 'Key Points', bullets }] : []),
        ],
      });
      const fileName = `${title.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 36)}-${Date.now()
        .toString()
        .slice(-4)}.pdf`;
      saveGeneratedPdf(fileName, pdfBuf);
      if (deliveryPhone) {
        const sent = await uploadAndSendMetaCloudMedia({
          toPhone: deliveryPhone,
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

    case 'send_table_as_image': {
      const title = String(args.title || 'Qone Table Report').trim();
      const subtitle = args.subtitle ? String(args.subtitle).trim() : undefined;
      const headers = Array.isArray(args.headers) ? args.headers.map((h) => String(h)) : [];
      const rows = Array.isArray(args.rows)
        ? args.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c)) : [String(r)]))
        : [];
      if (!deliveryPhone || headers.length === 0) {
        return {
          output: JSON.stringify({ ok: false, error: 'Delivery phone or table headers missing.' }),
          mutated: false,
        };
      }
      const pngBuf = renderTableToPngBuffer({ title, subtitle, headers, rows });
      const sent = await uploadAndSendMetaCloudMedia({
        toPhone: deliveryPhone,
        buffer: pngBuf,
        mimeType: 'image/png',
        fileName: `qone-table-${Date.now()}.png`,
        mediaType: 'image',
        caption: title,
      });
      return { output: JSON.stringify(sent), mutated: false };
    }

    case 'send_whatsapp_poll': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({ ok: false, error: 'Outbound sending is paused.' }),
          mutated: false,
        };
      }
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const question = String(args.question || '').trim();
      const options = Array.isArray(args.options) ? args.options.map((o) => String(o)) : [];
      const matched = findMatchingChat(state, rawTarget);
      if (matched && (matched.permission === 'blocked' || matched.permission === 'read_only')) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Chat "${matched.name}" is ${matched.permission}.`,
          }),
          mutated: false,
        };
      }
      const targetId = matched?.isGroup
        ? matched.id
        : normalizeWhatsAppPhone(matched?.phone || rawTarget);
      if (!targetId) {
        return {
          output: JSON.stringify({ ok: false, error: `Could not find chat "${rawTarget}".` }),
          mutated: false,
        };
      }
      const res = await callWorkerEndpoint('send-poll', {
        userId,
        phone: targetId,
        name: question,
        values: options,
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'send_whatsapp_location': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({ ok: false, error: 'Outbound sending is paused.' }),
          mutated: false,
        };
      }
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const matched = findMatchingChat(state, rawTarget);
      if (matched && (matched.permission === 'blocked' || matched.permission === 'read_only')) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Chat "${matched.name}" is ${matched.permission}.`,
          }),
          mutated: false,
        };
      }
      const targetId = matched?.isGroup
        ? matched.id
        : normalizeWhatsAppPhone(matched?.phone || rawTarget);
      if (!targetId) {
        return {
          output: JSON.stringify({ ok: false, error: `Could not find chat "${rawTarget}".` }),
          mutated: false,
        };
      }
      const res = await callWorkerEndpoint('send-location', {
        userId,
        phone: targetId,
        latitude: Number(args.latitude),
        longitude: Number(args.longitude),
        name: String(args.name || ''),
        address: String(args.address || ''),
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'send_whatsapp_event': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({ ok: false, error: 'Outbound sending is paused.' }),
          mutated: false,
        };
      }
      const rawTarget = String(args.targetNameOrPhone || '').trim();
      const matched = findMatchingChat(state, rawTarget);
      if (matched && (matched.permission === 'blocked' || matched.permission === 'read_only')) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Chat "${matched.name}" is ${matched.permission}.`,
          }),
          mutated: false,
        };
      }
      const targetId = matched?.isGroup
        ? matched.id
        : normalizeWhatsAppPhone(matched?.phone || rawTarget);
      if (!targetId) {
        return {
          output: JSON.stringify({ ok: false, error: `Could not find chat "${rawTarget}".` }),
          mutated: false,
        };
      }
      const res = await callWorkerEndpoint('send-event', {
        userId,
        phone: targetId,
        name: String(args.name || 'Meeting'),
        description: String(args.description || ''),
        startIso: String(args.startIso || ''),
        locationName: String(args.locationName || 'Google Meet'),
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'trigger_n8n_workflow': {
      const wfName = String(args.workflowName || '').trim().toLowerCase();
      const wf = (state.n8nWorkflows || []).find(
        (w) =>
          w.active &&
          (w.name.toLowerCase().includes(wfName) || wfName.includes(w.name.toLowerCase()))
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
            response: redactSecrets(text.slice(0, 1500)),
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

    case 'manage_scheduled_automations': {
      if (!Array.isArray(state.automations)) state.automations = [];
      const act = String(args.action || 'list').toLowerCase();
      const validDays = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

      if (act === 'configure_hourly_pulse') {
        if (typeof args.active === 'boolean') {
          state.settings.hourlyPulseEnabled = args.active;
        }
        const mins = Number(args.intervalMinutes);
        if (Number.isFinite(mins) && mins >= 30 && mins <= 240) {
          state.settings.hourlyPulseIntervalMinutes = Math.round(mins);
        }
        return {
          output: JSON.stringify({
            ok: true,
            hourlyPulseEnabled: state.settings.hourlyPulseEnabled !== false,
            hourlyPulseIntervalMinutes: state.settings.hourlyPulseIntervalMinutes || 60,
          }),
          mutated: true,
        };
      }

      if (act === 'list') {
        return {
          output: JSON.stringify({
            ok: true,
            hourlyPulseEnabled: state.settings.hourlyPulseEnabled !== false,
            hourlyPulseIntervalMinutes: state.settings.hourlyPulseIntervalMinutes || 60,
            count: state.automations.length,
            automations: state.automations.map((a) => ({
              id: a.id,
              name: a.name,
              active: a.active,
              scheduleTimeIst: a.scheduleTimeIst,
              days: a.days,
              prompt: a.prompt,
              lastRunDateIst: a.lastRunDateIst || null,
            })),
          }),
          mutated: false,
        };
      }

      if (act === 'create') {
        const name = String(args.name || '').trim() || 'Scheduled Qone Check';
        const prompt = String(args.prompt || '').trim();
        if (!prompt) {
          return {
            output: JSON.stringify({ ok: false, error: 'prompt is required to create an automation.' }),
            mutated: false,
          };
        }
        const rawTime = String(args.scheduleTimeIst || '09:00').trim();
        const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})$/);
        const scheduleTimeIst = timeMatch
          ? `${String(Math.min(23, Number(timeMatch[1]))).padStart(2, '0')}:${String(Math.min(59, Number(timeMatch[2]))).padStart(2, '0')}`
          : '09:00';
        const parsedDays = Array.isArray(args.days)
          ? (args.days
              .map((d) => String(d || '').trim().slice(0, 3))
              .map((d) => d.charAt(0).toUpperCase() + d.slice(1).toLowerCase())
              .filter((d) => validDays.has(d)) as ('Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun')[])
          : (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as ('Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun')[]);

        const created = {
          id: `auto-${Date.now().toString(36)}`,
          name,
          description: prompt.slice(0, 120),
          scheduleTimeIst,
          days: parsedDays.length > 0 ? parsedDays : (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as ('Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun')[]),
          type: 'custom_prompt' as const,
          targetPhones: deliveryPhone ? [deliveryPhone] : [],
          prompt,
          active: true,
        };
        state.automations.unshift(created);
        return {
          output: JSON.stringify({ ok: true, created }),
          mutated: true,
        };
      }

      const key = String(args.idOrName || args.name || '').trim().toLowerCase();
      const idx = state.automations.findIndex(
        (a) => a.id.toLowerCase() === key || a.name.toLowerCase().includes(key)
      );
      if (idx === -1) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No scheduled automation matched "${args.idOrName || args.name}".`,
            available: state.automations.map((a) => ({ id: a.id, name: a.name })),
          }),
          mutated: false,
        };
      }

      if (act === 'toggle') {
        const target = state.automations[idx];
        target.active = typeof args.active === 'boolean' ? args.active : !target.active;
        return {
          output: JSON.stringify({ ok: true, automation: target }),
          mutated: true,
        };
      }

      if (act === 'delete') {
        const [removed] = state.automations.splice(idx, 1);
        return {
          output: JSON.stringify({ ok: true, deleted: removed.name, id: removed.id }),
          mutated: true,
        };
      }

      return { output: JSON.stringify({ ok: false, error: `Unsupported action: ${act}` }), mutated: false };
    }

    case 'manage_watch_rules': {
      if (!Array.isArray(state.watchRules)) state.watchRules = [];
      const act = String(args.action || 'list').toLowerCase();

      if (act === 'list') {
        return {
          output: JSON.stringify({
            ok: true,
            count: state.watchRules.length,
            rules: state.watchRules,
          }),
          mutated: false,
        };
      }

      if (act === 'create') {
        const name = String(args.name || '').trim() || `Watch: ${String(args.matchValue || 'inbound').slice(0, 32)}`;
        const triggerType =
          args.triggerType === 'sender' ||
          args.triggerType === 'media_document' ||
          args.triggerType === 'any_inbound'
            ? args.triggerType
            : 'keyword';
        const actionType =
          args.actionType === 'save_to_wiki' ||
          args.actionType === 'log_to_sheet' ||
          args.actionType === 'auto_draft'
            ? args.actionType
            : 'alert_owner';
        const matchValue = String(args.matchValue || '').trim();
        if (triggerType !== 'any_inbound' && triggerType !== 'media_document' && !matchValue) {
          return {
            output: JSON.stringify({ ok: false, error: 'matchValue is required for keyword or sender watch rules.' }),
            mutated: false,
          };
        }

        const rule = {
          id: `watch-${Date.now().toString(36)}`,
          name,
          triggerType,
          matchValue,
          actionType,
          actionConfig: {
            ...(args.sheetName ? { sheetName: String(args.sheetName) } : {}),
            ...(args.replyHint ? { replyHint: String(args.replyHint) } : {}),
          },
          active: true,
          triggerCount: 0,
          createdAt: now,
        } as const;
        state.watchRules.unshift({ ...rule });
        return {
          output: JSON.stringify({ ok: true, rule }),
          mutated: true,
        };
      }

      const key = String(args.idOrName || args.name || '').trim().toLowerCase();
      const idx = state.watchRules.findIndex(
        (r) => r.id.toLowerCase() === key || r.name.toLowerCase().includes(key)
      );
      if (idx === -1) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No watch rule matched "${args.idOrName || args.name}".`,
            available: state.watchRules.map((r) => ({ id: r.id, name: r.name })),
          }),
          mutated: false,
        };
      }

      if (act === 'toggle') {
        state.watchRules[idx].active = !state.watchRules[idx].active;
        return {
          output: JSON.stringify({ ok: true, rule: state.watchRules[idx] }),
          mutated: true,
        };
      }

      if (act === 'delete') {
        const [removed] = state.watchRules.splice(idx, 1);
        return {
          output: JSON.stringify({ ok: true, deleted: removed.name, id: removed.id }),
          mutated: true,
        };
      }

      return { output: JSON.stringify({ ok: false, error: `Unsupported action: ${act}` }), mutated: false };
    }

    // ---- CROSS-DAY COMMITMENTS, SECRET WARNINGS, WHATSAPP POWER ACTIONS, GMAIL TRIAGE, CALENDAR SLOTS & ENCRYPTED VAULT ----
    case 'manage_commitments': {
      if (!Array.isArray(state.matters)) state.matters = [];
      const act = String(args.action || 'list').toLowerCase();

      if (act === 'sync') {
        const syncRes = await syncCrossDayCommitments(state, { force: true });
        const open = state.matters.filter((m) => !m.done).slice(0, 20);
        return {
          output: JSON.stringify({ ok: true, ...syncRes, open }),
          mutated: syncRes.added > 0 || syncRes.closed > 0,
        };
      }

      if (act === 'list') {
        const includeDone = args.includeDone === true;
        const items = state.matters
          .filter((m) => includeDone || !m.done)
          .slice(0, 25);
        return {
          output: JSON.stringify({
            ok: true,
            openCount: state.matters.filter((m) => !m.done).length,
            totalCount: state.matters.length,
            commitments: items,
          }),
          mutated: false,
        };
      }

      if (act === 'add') {
        const title = String(args.title || '').trim();
        if (!title) {
          return { output: JSON.stringify({ ok: false, error: 'title is required.' }), mutated: false };
        }
        const contactName = String(args.contactName || 'General').trim();
        const matched = findMatchingChat(state, contactName);
        const bucket =
          args.bucket === 'waiting' || args.bucket === 'later' ? args.bucket : 'needs_you';
        const dueAtIso =
          args.dueAtIso && !Number.isNaN(Date.parse(String(args.dueAtIso)))
            ? new Date(String(args.dueAtIso)).toISOString()
            : undefined;
        const item: ClawMatter = {
          id: `matter-${Date.now().toString(36)}`,
          chatId: matched?.id || 'manual',
          chatName: matched?.name || contactName,
          title,
          summary: title,
          bucket,
          updatedAt: now,
          ...(dueAtIso ? { dueAtIso } : {}),
          done: false,
        };
        state.matters.unshift(item);
        return {
          output: JSON.stringify({ ok: true, commitment: item }),
          mutated: true,
        };
      }

      const key = String(args.idOrQuery || '').trim().toLowerCase();
      const target = state.matters.find(
        (m) =>
          m.id.toLowerCase() === key ||
          m.title.toLowerCase().includes(key) ||
          m.chatName.toLowerCase().includes(key)
      );
      if (!target) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No commitment matched "${args.idOrQuery || ''}".`,
            open: state.matters.filter((m) => !m.done).slice(0, 10).map((m) => ({
              id: m.id,
              chatName: m.chatName,
              title: m.title,
            })),
          }),
          mutated: false,
        };
      }

      if (act === 'complete') {
        target.done = true;
        target.resolvedAt = now;
        return { output: JSON.stringify({ ok: true, completed: target }), mutated: true };
      }

      if (act === 'snooze') {
        const nextDue =
          args.dueAtIso && !Number.isNaN(Date.parse(String(args.dueAtIso)))
            ? new Date(String(args.dueAtIso)).toISOString()
            : new Date(Date.now() + 24 * 3600_000).toISOString();
        target.dueAtIso = nextDue;
        target.nudgedAt = undefined;
        return { output: JSON.stringify({ ok: true, snoozed: target }), mutated: true };
      }

      return { output: JSON.stringify({ ok: false, error: `Unsupported action: ${act}` }), mutated: false };
    }

    case 'dismiss_exposed_secret': {
      const act = String(args.action || 'list').toLowerCase();
      const active = getActiveExposedSecretWarnings(state);
      if (act === 'list') {
        return {
          output: JSON.stringify({
            ok: true,
            activeCount: active.length,
            warnings: active,
          }),
          mutated: false,
        };
      }
      const q = String(args.fingerprintOrQuery || '').trim().toLowerCase();
      if (!q) {
        return {
          output: JSON.stringify({ ok: false, error: 'fingerprintOrQuery is required to dismiss.' }),
          mutated: false,
        };
      }
      const matched = active.filter(
        (w) =>
          w.secretId.toLowerCase() === q ||
          w.chatName.toLowerCase().includes(q) ||
          w.secretType.toLowerCase().includes(q)
      );
      if (matched.length === 0) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No active secret alert matched "${args.fingerprintOrQuery}".`,
            active,
          }),
          mutated: false,
        };
      }
      if (!Array.isArray(state.acknowledgedSecretIds)) state.acknowledgedSecretIds = [];
      for (const m of matched) {
        if (!state.acknowledgedSecretIds.includes(m.secretId)) {
          state.acknowledgedSecretIds.push(m.secretId);
        }
      }
      return {
        output: JSON.stringify({
          ok: true,
          dismissedCount: matched.length,
          dismissed: matched.map((m) => ({ secretType: m.secretType, chatName: m.chatName, secretId: m.secretId })),
        }),
        mutated: true,
      };
    }

    case 'draft_whatsapp_status_for_approval': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({ ok: false, error: 'Outbound sending is paused (Global Send Policy = NEVER).' }),
          mutated: false,
        };
      }
      const text = String(args.text || '').trim();
      const userIntentQuote = String(args.userIntentQuote || '').trim();
      if (!text || !userIntentQuote) {
        return {
          output: JSON.stringify({ ok: false, error: 'Both text and userIntentQuote are required.' }),
          mutated: false,
        };
      }
      const draft: ApprovalDraft = {
        id: `status-${Date.now()}`,
        channel: 'whatsapp_status',
        targetPhone: 'status@broadcast',
        targetName: 'WhatsApp Status (24h)',
        message: text,
        reason: 'WhatsApp Status text update (approval-first)',
        source,
        status: 'pending',
        createdAt: now,
        idempotencyKey: `status-${Date.now()}`,
      };
      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: draft.id,
          channel: 'whatsapp_status',
          text,
          instruction:
            'Present the proposed WhatsApp Status text clearly and invite the user to reply "send" or react 👍 to publish it.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    case 'create_whatsapp_group': {
      const subject = String(args.subject || '').trim().slice(0, 100);
      const rawList = Array.isArray(args.participants)
        ? args.participants.map((p) => String(p || '').trim()).filter(Boolean)
        : [];
      if (!subject || rawList.length === 0) {
        return {
          output: JSON.stringify({ ok: false, error: 'Group subject and at least 1 participant are required.' }),
          mutated: false,
        };
      }
      const resolvedPhones: string[] = [];
      const unresolved: string[] = [];
      for (const item of rawList) {
        const direct = normalizeWhatsAppPhone(item);
        if (direct.length >= 10) {
          resolvedPhones.push(direct);
        } else {
          const cand = resolveWhatsAppRecipients(state, item)[0];
          if (cand?.phone) resolvedPhones.push(cand.phone);
          else unresolved.push(item);
        }
      }
      if (resolvedPhones.length === 0) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Could not resolve phone numbers for any listed group participants.',
            unresolved,
          }),
          mutated: false,
        };
      }
      const res = await callWorkerEndpoint(
        'create-group',
        { userId, subject, participants: Array.from(new Set(resolvedPhones)) },
        20000
      );
      return {
        output: JSON.stringify({
          ...res,
          unresolved,
        }),
        mutated: false,
      };
    }

    case 'manage_whatsapp_group_members': {
      const groupQuery = String(args.groupNameOrId || '').trim();
      const act = String(args.action || '').toLowerCase();
      const rawList = Array.isArray(args.participants)
        ? args.participants.map((p) => String(p || '').trim()).filter(Boolean)
        : [];
      if (!groupQuery || !['add', 'remove', 'promote', 'demote'].includes(act) || rawList.length === 0) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'groupNameOrId, valid action (add/remove/promote/demote), and participants are required.',
          }),
          mutated: false,
        };
      }
      const groupChat = groupQuery.includes('@g.us')
        ? { id: groupQuery, name: groupQuery, phone: groupQuery }
        : (state.chats || []).find(
            (c) => c.isGroup && (c.id === groupQuery || c.name.toLowerCase().includes(groupQuery.toLowerCase()))
          );
      if (!groupChat) {
        return {
          output: JSON.stringify({ ok: false, error: `Could not find a synced WhatsApp group matching "${groupQuery}".` }),
          mutated: false,
        };
      }
      const groupJid = groupChat.id.includes('@g.us')
        ? groupChat.id
        : groupChat.phone.includes('@g.us')
          ? groupChat.phone
          : `${groupChat.id.replace(/^wa-/, '').replace(/@.*$/, '')}@g.us`;
      const resolvedPhones: string[] = [];
      for (const item of rawList) {
        const direct = normalizeWhatsAppPhone(item);
        if (direct.length >= 10) resolvedPhones.push(direct);
        else {
          const cand = resolveWhatsAppRecipients(state, item)[0];
          if (cand?.phone) resolvedPhones.push(cand.phone);
        }
      }
      if (resolvedPhones.length === 0) {
        return {
          output: JSON.stringify({ ok: false, error: 'Could not resolve phone numbers for the specified participants.' }),
          mutated: false,
        };
      }
      const res = await callWorkerEndpoint(
        'group-participants',
        { userId, groupId: groupJid, action: act, participants: Array.from(new Set(resolvedPhones)) },
        20000
      );
      return {
        output: JSON.stringify({ ...res, groupName: groupChat.name }),
        mutated: false,
      };
    }

    case 'manage_gmail_message': {
      const messageId = String(args.messageId || '').trim();
      const action = String(args.action || '').trim() as GmailTriageAction;
      const labelName = args.labelName ? String(args.labelName).trim() : undefined;
      const res = await modifyGmailMessage(state, { messageId, action, labelName }, userId);
      return {
        output: JSON.stringify(
          res.ok
            ? res
            : {
                ok: false,
                error: res.error,
                ...(res.needsReconnect ? { connectUrl: buildGoogleConnectUrl(state, undefined, userId) } : {}),
              }
        ),
        mutated: false,
      };
    }

    case 'draft_email_forward_for_approval': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          output: JSON.stringify({ ok: false, error: 'Outbound sending is paused (Global Send Policy = NEVER).' }),
          mutated: false,
        };
      }
      const messageId = String(args.messageId || '').trim();
      const to = String(args.to || '').trim();
      const cc = Array.isArray(args.cc)
        ? args.cc.map((e) => String(e || '').trim()).filter((e) => e.includes('@'))
        : undefined;
      const note = args.note ? String(args.note).trim() : '';
      if (!messageId || !to || !to.includes('@')) {
        return {
          output: JSON.stringify({ ok: false, error: 'Valid messageId and recipient email (to) are required.' }),
          mutated: false,
        };
      }
      const orig = await getGmailMessageDetail(state, messageId, userId);
      if (!orig.ok || !orig.message) {
        return {
          output: JSON.stringify({
            ok: false,
            error: orig.error || 'Could not load original email to forward.',
            connectUrl: buildGoogleConnectUrl(state, undefined, userId),
          }),
          mutated: false,
        };
      }
      const m = orig.message;
      const fwdSubject = /^fwd:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`;
      const fwdBody = [
        note ? `${note}\n` : '',
        '---------- Forwarded message ---------',
        `From: ${m.from}`,
        `Date: ${m.date}`,
        `Subject: ${m.subject}`,
        '',
        redactSecrets(m.body || '').slice(0, 5000),
      ]
        .filter((line) => line !== '')
        .join('\n');

      const draft: ApprovalDraft = {
        id: `fwd-${Date.now()}`,
        channel: 'email',
        targetPhone: '',
        targetEmail: to,
        ...(cc && cc.length > 0 ? { cc } : {}),
        subject: fwdSubject,
        targetName: to,
        message: fwdBody,
        reason: `Forward email "${m.subject}" via ${source}`,
        source,
        status: 'pending',
        createdAt: now,
        idempotencyKey: `fwd-${Date.now()}-${to.toLowerCase()}`,
      };
      state.approvals.unshift(draft);
      return {
        output: JSON.stringify({
          ok: true,
          status: 'pending_approval',
          draftId: draft.id,
          to,
          ...(cc && cc.length > 0 ? { cc } : {}),
          subject: fwdSubject,
          preview: fwdBody.slice(0, 500),
          instruction:
            'Present this forwarded email draft clearly and invite the user to reply "send" or react 👍 to forward it via Gmail.',
        }),
        mutated: true,
        createdApproval: draft,
      };
    }

    case 'find_calendar_free_slots': {
      const res = await findCalendarFreeSlots(
        state,
        {
          dateIso: args.dateIso ? String(args.dateIso).trim() : undefined,
          daysAhead: typeof args.daysAhead === 'number' ? args.daysAhead : undefined,
          durationMinutes: typeof args.durationMinutes === 'number' ? args.durationMinutes : undefined,
          workStartHourIst: typeof args.workStartHourIst === 'number' ? args.workStartHourIst : undefined,
          workEndHourIst: typeof args.workEndHourIst === 'number' ? args.workEndHourIst : undefined,
        },
        userId
      );
      return {
        output: JSON.stringify(
          res.ok
            ? res
            : { ok: false, error: res.error, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'manage_vault_logins': {
      const act = String(args.action || 'list').toLowerCase();
      if (act === 'list') {
        return {
          output: JSON.stringify({
            ok: true,
            count: (state.vaultLogins || []).length,
            vaultLogins: (state.vaultLogins || []).map((v) => ({
              id: v.id,
              alias: v.alias,
              origin: v.origin,
              username: v.username,
              hasEncryptedSecret: Boolean(v.passwordEncrypted),
              createdAt: v.createdAt,
            })),
          }),
          mutated: false,
        };
      }
      if (act === 'delete') {
        const key = String(args.idOrAlias || '').trim().toLowerCase();
        const before = (state.vaultLogins || []).length;
        state.vaultLogins = (state.vaultLogins || []).filter(
          (v) => v.id.toLowerCase() !== key && !v.alias.toLowerCase().includes(key)
        );
        const removed = before - state.vaultLogins.length;
        return {
          output: JSON.stringify({
            ok: removed > 0,
            removedCount: removed,
            ...(removed === 0 ? { error: `No vault login matched "${args.idOrAlias || ''}".` } : {}),
          }),
          mutated: removed > 0,
        };
      }
      return { output: JSON.stringify({ ok: false, error: `Unsupported action: ${act}` }), mutated: false };
    }

    case 'browser_vault_login': {
      const query = String(args.aliasOrOrigin || '').trim().toLowerCase();
      const queryOrigin = normalizeVaultOrigin(query);
      const entry = (state.vaultLogins || []).find(
        (v) =>
          v.alias.toLowerCase() === query ||
          v.alias.toLowerCase().includes(query) ||
          (queryOrigin && normalizeVaultOrigin(v.origin) === queryOrigin)
      );
      if (!entry) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `No saved Browser Vault credential matched "${args.aliasOrOrigin || ''}". Add it first in Qone Settings -> Browser Vault.`,
            savedAliases: (state.vaultLogins || []).map((v) => ({ alias: v.alias, origin: v.origin })),
          }),
          mutated: false,
        };
      }
      const res = await browserVaultAutofillLogin(userId, entry, args.submit !== false);
      return {
        output: JSON.stringify({
          ...res,
          visibleText: redactSecrets(res.visibleText || ''),
          liveBrowserUrl: `${baseUrl}/browser`,
        }),
        mutated: false,
      };
    }

    // ---- EXECUTIVE INTELLIGENCE, FOCUS SHIELD, UPI LEDGER & INDIAN SUPER-APPS ----
    case 'get_relationship_radar': {
      const limit = typeof args.limit === 'number' ? args.limit : undefined;
      const onlyAtRisk = args.onlyAtRisk === true;
      const res = buildRelationshipRadar(state, { limit, onlyAtRisk });
      return { output: JSON.stringify({ ok: true, ...res }), mutated: false };
    }

    case 'get_person_dossier': {
      const query = String(args.query || '').trim();
      const res = await buildPersonDossier(state, query, userId);
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'generate_negotiation_options': {
      const res = await generateNegotiationOptions(state, {
        targetNameOrPhone: String(args.targetNameOrPhone || '').trim(),
        objectionContext: args.objectionContext ? String(args.objectionContext).trim() : undefined,
        floorPriceHint: args.floorPriceHint ? String(args.floorPriceHint).trim() : undefined,
      });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'scan_expense_ledger': {
      const daysBack = typeof args.daysBack === 'number' ? args.daysBack : undefined;
      const includeGmail = args.includeGmail !== false;
      const res = await scanExpenseLedger(state, { daysBack, includeGmail, userId });
      return {
        output: JSON.stringify({ ok: true, ...res }),
        mutated: res.addedCount > 0,
      };
    }

    case 'log_expense_to_sheet': {
      const sheetName = args.sheetName ? String(args.sheetName).trim() : undefined;
      const res = await syncLedgerToGoogleSheet(state, userId, sheetName);
      return {
        output: JSON.stringify(
          res.ok
            ? res
            : { ...res, connectUrl: buildGoogleConnectUrl(state, undefined, userId) }
        ),
        mutated: false,
      };
    }

    case 'generate_commute_audio_briefing': {
      const sendToWhatsApp = args.sendToWhatsApp === true;
      const voice = args.voice ? String(args.voice).trim() : undefined;
      const res = await generateCommuteAudioBriefing(state, userId, { sendToWhatsApp, voice });
      return {
        output: JSON.stringify({
          ...res,
          ...(res.record.audioUrl ? { fullAudioUrl: `${baseUrl}${res.record.audioUrl}` } : {}),
        }),
        mutated: true,
      };
    }

    case 'manage_focus_shield': {
      const act = String(args.action || 'status').toLowerCase();
      if (act === 'enable') {
        const focus = activateFocusShield(state, {
          durationMinutes: typeof args.durationMinutes === 'number' ? args.durationMinutes : undefined,
          label: args.label ? String(args.label) : undefined,
          vipNamesOrPhones: Array.isArray(args.vipNamesOrPhones)
            ? args.vipNamesOrPhones.map((v) => String(v))
            : undefined,
          autoAckMessage: args.autoAckMessage ? String(args.autoAckMessage) : undefined,
        });
        return {
          output: JSON.stringify({
            ok: true,
            action: 'enabled',
            focusShield: focus,
            endsAtIst: formatIstShortTime(focus.endsAt),
          }),
          mutated: true,
        };
      }
      if (act === 'disable') {
        const res = deactivateFocusShield(state);
        return {
          output: JSON.stringify({
            ok: true,
            action: 'disabled',
            wasActive: res.wasActive,
            label: res.label,
            heldCount: res.heldMessages.length,
            heldMessages: res.heldMessages,
            catchUpSummary: res.catchUpSummary,
          }),
          mutated: true,
        };
      }
      const fsState = state.focusShield;
      const isLive = Boolean(fsState?.active && Date.parse(fsState.endsAt || '') > Date.now());
      return {
        output: JSON.stringify({
          ok: true,
          action: 'status',
          active: isLive,
          focusShield: fsState || null,
          heldCount: fsState?.heldMessages?.length || 0,
        }),
        mutated: false,
      };
    }

    case 'check_booking_or_order': {
      const query = String(args.query || '').trim();
      const app = args.app ? String(args.app).trim() : undefined;
      const res = await checkBookingOrOrderMultiSource(state, { query, app, userId });
      return { output: JSON.stringify(res), mutated: false };
    }

    case 'prepare_super_app_order': {
      const rawInput = String(args.app || '').trim().toLowerCase();
      const resolvedDir = resolveAndroidApp(rawInput);
      const appKeyRaw = resolvedDir?.key || rawInput;
      const allowedApps = [
        'abhibus',
        'redbus',
        'swiggy',
        'zomato',
        'blinkit',
        'zepto',
        'amazon',
        'irctc',
        'makemytrip',
        'uber',
        'rapido',
        'ola',
      ] as const;
      if (!(allowedApps as readonly string[]).includes(appKeyRaw)) {
        return {
          output: JSON.stringify({
            ok: false,
            error: `Unsupported super-app "${args.app}". Supported: ${allowedApps.join(', ')}.`,
          }),
          mutated: false,
        };
      }
      const query = String(args.query || '').trim();
      if (!query) {
        return {
          output: JSON.stringify({ ok: false, error: 'query is required.' }),
          mutated: false,
        };
      }
      const catalogMap = SUPER_APP_CATALOG as Record<string, SuperAppCatalogEntry | undefined>;
      const entry = catalogMap[appKeyRaw];
      const fallbackDir = resolvedDir || resolveAndroidApp(appKeyRaw);
      const appName = entry?.name || fallbackDir?.name || appKeyRaw;
      const searchWebUrl = entry
        ? entry.buildSearchWebUrl(query)
        : fallbackDir?.webUrl || `https://www.google.com/search?q=${encodeURIComponent(`${appName} ${query}`)}`;
      const deepLinkUrl = entry ? entry.buildDeepLink(query) : `${appKeyRaw}://`;
      const liveBrowserUrl = `${baseUrl}/browser`;

      let browserResult: Record<string, unknown> | undefined;
      if (args.openInCloudBrowser === true) {
        const opened = await browserOpenUrl(userId, searchWebUrl);
        browserResult = {
          ...opened,
          textSummary: redactSecrets(opened.textSummary || ''),
        };
      }

      let phoneTask: PhoneActionTask | undefined;
      if (args.alsoQueuePhoneApp !== false) {
        const phoneApp = appKeyRaw as PhoneActionTask['app'];
        phoneTask = createPhoneActionTask(state, {
          app: phoneApp,
          title: `${appName}: ${query.slice(0, 48)}`,
          description: `Open ${appName} for "${query}". Review items & complete checkout directly on your phone.`,
          query,
          ...(!entry ? { customUrl: searchWebUrl } : {}),
        });
      }

      return {
        output: JSON.stringify({
          ok: true,
          app: appKeyRaw,
          appName,
          query,
          searchWebUrl,
          deepLinkUrl,
          liveBrowserUrl,
          ...(browserResult ? { browser: browserResult } : {}),
          ...(phoneTask ? { phoneTask } : {}),
          checkoutGuardrail: `NEVER complete payment or final checkout autonomously. Instruct the user to review the cart/options and complete checkout themselves on ${liveBrowserUrl} or by tapping their 1-tap phone card.`,
        }),
        mutated: Boolean(phoneTask),
      };
    }

    case 'dispatch_phone_app_action': {
      const validPhoneApps = new Set<PhoneActionTask['app']>([
        'abhibus',
        'redbus',
        'swiggy',
        'zomato',
        'blinkit',
        'zepto',
        'uber',
        'ola',
        'rapido',
        'amazon',
        'irctc',
        'makemytrip',
        'maps',
        'upi',
        'dialer',
        'web',
      ]);
      const rawAppInput = String(args.app || 'web').trim().toLowerCase();
      const normalizedApp = (resolveAndroidApp(rawAppInput)?.key || rawAppInput) as PhoneActionTask['app'];
      const app: PhoneActionTask['app'] = validPhoneApps.has(normalizedApp) ? normalizedApp : 'web';
      const title = String(args.title || '').trim() || `Open ${app.toUpperCase()}`;
      const description = String(args.description || args.query || title).trim();
      const task = createPhoneActionTask(state, {
        app,
        title,
        description,
        query: args.query ? String(args.query).trim() : undefined,
        customUrl: args.customUrl ? String(args.customUrl).trim() : undefined,
      });
      return {
        output: JSON.stringify({ ok: true, task }),
        mutated: true,
      };
    }

    case 'manage_stale_approvals': {
      const act = String(args.action || 'list').toLowerCase();
      const olderThanHours = Math.max(1, Math.min(720, Number(args.olderThanHours) || 48));
      const thresholdMs = olderThanHours * 3_600_000;
      const nowMs = Date.now();
      const pending = (state.approvals || []).filter((a) => a.status === 'pending');

      if (act === 'list') {
        const items = pending.map((a) => {
          const ageMs = Math.max(0, nowMs - (Date.parse(a.createdAt || '') || nowMs));
          const ageHours = +(ageMs / 3_600_000).toFixed(1);
          return {
            id: a.id,
            targetName: a.targetName,
            source: a.source,
            channel: a.channel || 'whatsapp',
            ageHours,
            isStale: ageMs >= thresholdMs,
            createdAt: a.createdAt,
            preview: redactSecrets(a.message || '').slice(0, 100),
          };
        });
        return {
          output: JSON.stringify({
            ok: true,
            pendingCount: items.length,
            staleThresholdHours: olderThanHours,
            staleCount: items.filter((i) => i.isStale).length,
            automationCount: items.filter((i) => i.source === 'automation').length,
            items,
          }),
          mutated: false,
        };
      }

      let clearedCount = 0;
      for (const draft of pending) {
        const ageMs = Math.max(0, nowMs - (Date.parse(draft.createdAt || '') || nowMs));
        const shouldExpire =
          (act === 'expire_stale' && ageMs >= thresholdMs) ||
          (act === 'dismiss_all_automation' && draft.source === 'automation') ||
          act === 'dismiss_all_pending';
        if (shouldExpire) {
          draft.status = 'rejected';
          draft.resolvedAt = now;
          draft.error =
            act === 'expire_stale'
              ? `Auto-expired after ${olderThanHours}h without approval`
              : act === 'dismiss_all_automation'
                ? 'Dismissed automation draft in bulk'
                : 'Dismissed pending draft in bulk';
          clearedCount++;
        }
      }

      return {
        output: JSON.stringify({
          ok: true,
          action: act,
          clearedCount,
          remainingPendingCount: (state.approvals || []).filter((a) => a.status === 'pending').length,
        }),
        mutated: clearedCount > 0,
      };
    }

    case 'add_manual_ledger_entry': {
      const vendor = String(args.vendor || '').trim();
      const amountInr = Number(args.amountInr);
      const direction: LedgerEntry['direction'] =
        String(args.direction || '').toLowerCase() === 'income' ? 'income' : 'expense';
      if (!vendor || !Number.isFinite(amountInr) || amountInr <= 0) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Valid vendor name and positive amountInr are required.',
          }),
          mutated: false,
        };
      }
      const validCategories = new Set<LedgerEntry['category']>([
        'travel',
        'food',
        'telecom',
        'software',
        'client_payment',
        'bills',
        'other',
      ]);
      const rawCat = String(args.category || '').trim() as LedgerEntry['category'];
      const category: LedgerEntry['category'] = validCategories.has(rawCat)
        ? rawCat
        : direction === 'income'
          ? 'client_payment'
          : 'other';

      const entry: LedgerEntry = {
        id: `led_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        dateIso: now,
        vendor: vendor.slice(0, 60),
        amountInr: +amountInr.toFixed(2),
        direction,
        category,
        source: 'manual',
        sourceChatName: 'Manual Entry',
        ...(args.notes ? { notes: redactSecrets(String(args.notes).trim()).slice(0, 180) } : {}),
      };
      if (!Array.isArray(state.ledgerEntries)) state.ledgerEntries = [];
      state.ledgerEntries.unshift(entry);
      if (state.ledgerEntries.length > 500) {
        state.ledgerEntries = state.ledgerEntries.slice(0, 500);
      }
      return {
        output: JSON.stringify({ ok: true, entry }),
        mutated: true,
      };
    }

    case 'list_phone_action_tasks': {
      const includeCompleted = args.includeCompleted === true;
      const allTasks = Array.isArray(state.phoneTasks) ? state.phoneTasks : [];
      const tasks = includeCompleted
        ? allTasks
        : allTasks.filter((t) => t.status === 'pending');
      return {
        output: JSON.stringify({
          ok: true,
          count: tasks.length,
          pendingCount: allTasks.filter((t) => t.status === 'pending').length,
          tasks,
        }),
        mutated: false,
      };
    }

    case 'check_upcoming_renewals': {
      const daysAhead = Math.min(90, Math.max(1, Math.round(Number(args.daysAhead) || 10)));
      const scanRes = await scanExpenseLedger(state, {
        daysBack: 90,
        includeGmail: false,
        userId,
      });
      const nowMs = Date.now();
      const windowEndMs = nowMs + daysAhead * 86_400_000;
      const renewals = (state.ledgerEntries || [])
        .filter((e) => {
          if (!e.recurringRenewalIso) return false;
          const rMs = Date.parse(e.recurringRenewalIso);
          return !Number.isNaN(rMs) && rMs >= nowMs - 86_400_000 && rMs <= windowEndMs;
        })
        .sort(
          (a, b) =>
            (Date.parse(a.recurringRenewalIso || '') || 0) -
            (Date.parse(b.recurringRenewalIso || '') || 0)
        );
      return {
        output: JSON.stringify({
          ok: true,
          daysAhead,
          count: renewals.length,
          renewals,
        }),
        mutated: scanRes.addedCount > 0,
      };
    }

    case 'get_user_current_location': {
      const loc = state.lastKnownLocation;
      if (
        loc &&
        typeof loc.lat === 'number' &&
        typeof loc.lng === 'number' &&
        Number.isFinite(loc.lat) &&
        Number.isFinite(loc.lng)
      ) {
        const updatedMs = Date.parse(loc.updatedAt || '');
        const ageMinutes = Number.isFinite(updatedMs)
          ? Math.max(0, Math.round((Date.now() - updatedMs) / 60_000))
          : null;
        const displayLabel =
          [loc.area, loc.city, loc.state, loc.postalCode].filter(Boolean).join(', ') ||
          loc.address ||
          `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
        return {
          output: JSON.stringify({
            ok: true,
            hasLiveGps: true,
            location: loc,
            displayLabel,
            ageMinutes,
          }),
          mutated: false,
        };
      }

      // Live GPS not synced yet — infer best available location from userFacts + recent travel/WhatsApp/history mentions
      const cityAreaRegex =
        /\b(Bengaluru|Bangalore|Indiranagar|Koramangala|HSR\s*Layout|Whitefield|BTM\s*Layout|Jayanagar|Malleshwaram|Electronic\s*City|Marathahalli|Yelahanka|Bellandur|JP\s*Nagar|Hebbal|Rajajinagar|Majestic|Puttur|Mangaluru|Mangalore|Mysuru|Mysore|Hyderabad|Mumbai|Delhi|Gurugram|Noida|Chennai|Pune|Kolkata|Kochi|Goa|Udupi|Hubballi|Belagavi)\b/gi;
      const inferredSignals: Array<{ source: string; detail: string }> = [];
      const detectedPlaces: string[] = [];
      const pushPlace = (place: string) => {
        const clean = place.trim().replace(/\s+/g, ' ');
        if (clean && !detectedPlaces.some((p) => p.toLowerCase() === clean.toLowerCase())) {
          detectedPlaces.push(clean);
        }
      };

      for (const fact of state.userFacts || []) {
        const isLocFact =
          /\b(location|city|area|address|home|office|base|stay|neighborhood|locality|boarding|region|state|country|pin)\b/i.test(
            fact.key
          );
        const matches = fact.value.match(cityAreaRegex);
        if (isLocFact || matches) {
          inferredSignals.push({
            source: `userFact:${fact.key}`,
            detail: redactSecrets(fact.value).slice(0, 140),
          });
          if (isLocFact) pushPlace(fact.value);
          if (matches) matches.forEach(pushPlace);
        }
      }

      // Scan recent agent history for boarding points / cities
      for (const h of [...(state.agentHistory || [])].slice(-12).reverse()) {
        const boarding = h.text.match(/\bboarding\s+point\s*[:\-]?\s*([A-Za-z0-9 ,.-]{3,40})/i);
        if (boarding?.[1]) {
          pushPlace(boarding[1]);
          inferredSignals.push({ source: 'recent_chat', detail: redactSecrets(boarding[0]).slice(0, 100) });
        }
        const m = h.text.match(cityAreaRegex);
        if (m) m.forEach(pushPlace);
      }

      // Scan recent non-archived, non-blocked WhatsApp messages
      const recentChats = [...(state.chats || [])]
        .filter((c) => c && !c.archived && c.permission !== 'blocked')
        .sort((a, b) => (Date.parse(b.lastTimestamp || '') || 0) - (Date.parse(a.lastTimestamp || '') || 0))
        .slice(0, 20);
      for (const c of recentChats) {
        for (const msg of (c.messages || []).slice(-5)) {
          const text = String(msg.body || '');
          const boarding = text.match(/\bboarding\s+point\s*[:\-]?\s*([A-Za-z0-9 ,.-]{3,45})/i);
          if (boarding?.[1]) {
            pushPlace(boarding[1]);
            inferredSignals.push({
              source: `whatsapp:${c.name}`,
              detail: redactSecrets(boarding[0]).slice(0, 100),
            });
          }
          const m = text.match(cityAreaRegex);
          if (m && inferredSignals.length < 5) {
            m.forEach(pushPlace);
            inferredSignals.push({
              source: `whatsapp:${c.name}`,
              detail: redactSecrets(text).slice(0, 110),
            });
          }
        }
      }

      const inferredLocation =
        detectedPlaces.length > 0 ? detectedPlaces.slice(0, 4).join(', ') : null;

      return {
        output: JSON.stringify({
          ok: true,
          hasLiveGps: false,
          inferredLocation,
          inferredSignals: inferredSignals.slice(0, 5),
          hint: 'Open Qone Android app and allow Location permission once so live GPS syncs automatically.',
        }),
        mutated: false,
      };
    }

    case 'run_phone_app_automation': {
      const appRaw = String(args.app || '').trim();
      const goal = String(args.goal || '').trim();
      if (!appRaw || !goal) {
        return {
          output: JSON.stringify({
            ok: false,
            error: 'Both app and goal are required to queue a Phone Autopilot job.',
          }),
          mutated: false,
        };
      }
      const maxSteps =
        args.maxSteps !== undefined && Number.isFinite(Number(args.maxSteps))
          ? Number(args.maxSteps)
          : undefined;
      const resolved = resolveAndroidApp(appRaw) || resolveAndroidApp(goal);
      const job = createPhoneAutomationJob(state, {
        app: resolved?.key || appRaw,
        goal,
        targetPackage: resolved?.packageName,
        maxSteps,
      });

      const registeredAndroidDevices = (state.mobileDevices || [])
        .filter((d) => d.platform === 'android')
        .map((d) => ({
          id: d.id,
          deviceName: d.deviceName || 'Android Phone',
          appVersion: d.appVersion || 'unknown',
          hasAutopilotApk: /-autopilot\b/i.test(String(d.appVersion || '')),
          lastSeenAt: d.lastSeenAt,
        }));
      const hasAutopilotDevice = registeredAndroidDevices.some((d) => d.hasAutopilotApk);

      return {
        output: JSON.stringify({
          ok: true,
          job,
          resolvedApp: resolved
            ? {
                key: resolved.key,
                name: resolved.name,
                packageName: resolved.packageName,
                webUrl: resolved.webUrl,
              }
            : null,
          supportedApps: ANDROID_APP_DIRECTORY.map((a) => a.key),
          registeredAndroidDevices,
          hasAutopilotDevice,
          safetyGuardrail:
            'ALWAYS hard-stops before any UPI, payment, card, net-banking, or OTP screen.',
          instruction:
            'Tell the user Qone Phone Autopilot has queued this task on their phone (and note that if they have the Autopilot APK with Accessibility enabled, it will open the app automatically and stop before payment; if on Play Store edition, they can also open it via the phone action card).',
        }),
        mutated: true,
      };
    }

    case 'get_phone_automation_status': {
      const action = String(args.action || 'status').trim().toLowerCase();
      const jobId = args.jobId ? String(args.jobId).trim() : '';
      const jobs = Array.isArray(state.phoneAutomationJobs) ? state.phoneAutomationJobs : [];

      if (action === 'cancel') {
        let cancelledCount = 0;
        const cancelledIds: string[] = [];
        for (const job of jobs) {
          if (jobId && job.id !== jobId) continue;
          if (
            job.status === 'queued' ||
            job.status === 'running' ||
            job.status === 'awaiting_payment'
          ) {
            job.status = 'cancelled';
            job.lastActionNote = 'Cancelled via get_phone_automation_status';
            job.updatedAt = now;
            cancelledCount++;
            cancelledIds.push(job.id);
          }
        }
        return {
          output: JSON.stringify({
            ok: true,
            action: 'cancel',
            cancelledCount,
            cancelledIds,
          }),
          mutated: cancelledCount > 0,
        };
      }

      const targetJob = jobId ? jobs.find((j) => j.id === jobId) : jobs[0];
      const activeJobs = jobs.filter(
        (j) =>
          j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_payment'
      );
      return {
        output: JSON.stringify({
          ok: true,
          action: 'status',
          found: Boolean(targetJob),
          job: targetJob || null,
          activeCount: activeJobs.length,
          totalJobs: jobs.length,
          recentJobs: jobs.slice(0, 5).map((j) => ({
            id: j.id,
            app: j.app,
            targetPackage: j.targetPackage,
            goal: j.goal,
            status: j.status,
            stepCount: j.stepCount,
            maxSteps: j.maxSteps,
            resultSummary: j.resultSummary,
            updatedAt: j.updatedAt,
          })),
        }),
        mutated: false,
      };
    }

    default:
      return {
        output: JSON.stringify({ ok: false, error: `Unknown tool: ${toolName}` }),
        mutated: false,
      };
  }
}
