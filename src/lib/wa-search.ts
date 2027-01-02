import { ClawChat, ClawWorkspace, TriageBucket } from './types';
import {
  isBusinessLeadAlertChat,
  isPromotionalChat,
  isTransactionalServiceChat,
} from './promo-filter';
import { redactSecrets } from './secret-guard';

const IST_TIMEZONE = 'Asia/Kolkata';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'have',
  'has',
  'was',
  'were',
  'are',
  'about',
  'into',
  'your',
  'their',
  'what',
  'when',
  'where',
  'which',
  'who',
]);

function getAccessibleChats(state: ClawWorkspace, includeArchived = false): ClawChat[] {
  return (state.chats || []).filter(
    (c) => Boolean(c) && c.permission !== 'blocked' && (includeArchived || !c.archived)
  );
}

function getBlockedOrArchivedChatIds(state: ClawWorkspace): Set<string> {
  const blocked = new Set<string>();
  for (const c of state.chats || []) {
    if (c && (c.permission === 'blocked' || c.archived)) {
      blocked.add(c.id);
    }
  }
  return blocked;
}

function normalizeDigits(val?: string): string {
  return String(val || '').replace(/\D/g, '');
}

function last10(val?: string): string {
  const d = normalizeDigits(val);
  return d.length >= 10 ? d.slice(-10) : d;
}

function formatIstTimestamp(isoOrDate?: string | Date): string {
  if (!isoOrDate) return '';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(d);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')} ${get('dayPeriod')} IST`;
}

function formatIstDateOnly(isoOrDate?: string | Date): string {
  if (!isoOrDate) return '';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('day')} ${get('month')} ${get('year')}`;
}

function getIstMonthInfo(isoOrDate?: string | Date): { monthKey: string; monthLabel: string } {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate || '');
  if (Number.isNaN(d.getTime())) {
    return { monthKey: '0000-00', monthLabel: 'Unknown' };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: 'short',
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value || '0000';
  const monthShort = parts.find((p) => p.type === 'month')?.value || 'Jan';
  const monthIdx = MONTH_INDEX[monthShort.toLowerCase()] ?? 0;
  const monthNum = String(monthIdx + 1).padStart(2, '0');
  return {
    monthKey: `${year}-${monthNum}`,
    monthLabel: `${monthShort} ${year}`,
  };
}

const FILLER_MSG_REGEX =
  /^(?:ok(?:ay)?|kk?|yes|yeah|yep|yup|no|nope|nah|sure|noted|done|fine|cool|great|nice|thanks?|thx|ty|welcome|np|good\s*(?:morning|night|evening|afternoon)|gm|gn|hi+|hello+|hey+|hmm+|hm+|haan|ha|ji|thik\s*hai|theek\s*hai|s|👍|👌|🙏|😂|❤️|✅|🔥|\.+|!+|\?+)$/i;

function scoreMessageSubstantiveness(msg: ClawChat['messages'][number]): number {
  const body = (msg.body || '').trim();
  const hasFile = Boolean(msg.fileName || msg.mediaType === 'document');
  if (!body && !hasFile) return 0;
  if (body && FILLER_MSG_REGEX.test(body)) return 1;

  let score = 10;
  score += Math.min(40, Math.floor(body.length / 4));
  const words = body.split(/\s+/).filter(Boolean).length;
  if (words >= 4) score += 12;
  if (words >= 10) score += 10;
  if (/https?:\/\/\S+/i.test(body)) score += 18;
  if (hasFile) score += 16;
  if (/₹|\brs\.?\s*\d|\binr\b|\b\d+(?:\.\d+)?\s*(?:k|lakh|lakhs|cr|crore)\b/i.test(body)) {
    score += 14;
  }
  if (
    /\b(signed|approved|delivered|invoice|proposal|mou|contract|agreement|prototype|milestone|deadline|launch|deploy|meeting|confirm|confirmed|paid|payment|budget|quote|quotation|final|report|demo|client|project)\b/i.test(
      body
    )
  ) {
    score += 18;
  }
  return score;
}

function pickBestFromSlice<T>(items: T[], getScore: (item: T) => number): T {
  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < items.length; i++) {
    const sc = getScore(items[i]);
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = i;
    }
  }
  return items[bestIdx];
}

/**
 * Sample evenly across a chronologically sorted sequence when a multi-week/multi-month
 * window exceeds `limit`:
 * - Keeps the earliest ~20% of slots
 * - Samples evenly spaced middle checkpoints across every active week/month (preferring
 *   substantive messages over 1-word filler)
 * - Keeps the most recent ~40% of slots
 */
function sampleChronologicallyAcrossRange<T>(
  items: T[],
  limit: number,
  getTs: (item: T) => number,
  getScore: (item: T) => number
): T[] {
  if (limit <= 0) return [];
  if (items.length <= limit) return items;
  if (limit === 1) return [items[items.length - 1]];
  if (limit === 2) return [items[0], items[items.length - 1]];

  let firstCount = Math.max(1, Math.floor(limit * 0.2));
  let lastCount = Math.max(1, Math.floor(limit * 0.4));
  if (firstCount + lastCount >= limit) {
    lastCount = Math.max(1, limit - firstCount - 1);
    if (firstCount + lastCount >= limit) {
      firstCount = Math.max(1, limit - lastCount - 1);
    }
  }
  const midCount = limit - firstCount - lastCount;

  const indexed = items.map((item, idx) => ({ item, idx }));
  const firstSlice = indexed.slice(0, firstCount);
  const lastSlice = indexed.slice(indexed.length - lastCount);
  const middlePool = indexed.slice(firstCount, indexed.length - lastCount);

  let midSelected: Array<{ item: T; idx: number }> = [];
  if (middlePool.length <= midCount) {
    midSelected = middlePool;
  } else if (midCount > 0) {
    // Group middlePool into chronological 7-day IST-aligned buckets
    const weekBuckets: Array<Array<{ item: T; idx: number }>> = [];
    const weekKeyToBucketIdx = new Map<number, number>();
    for (const entry of middlePool) {
      const ts = getTs(entry.item);
      const weekKey = ts > 0 ? Math.floor((ts + 19800_000) / (7 * 86400_000)) : 0;
      const bIdx = weekKeyToBucketIdx.get(weekKey);
      if (bIdx !== undefined) {
        weekBuckets[bIdx].push(entry);
      } else {
        weekKeyToBucketIdx.set(weekKey, weekBuckets.length);
        weekBuckets.push([entry]);
      }
    }

    if (weekBuckets.length <= midCount) {
      const alloc = weekBuckets.map(() => 1);
      let rem = midCount - weekBuckets.length;
      while (rem > 0) {
        let bestI = -1;
        let bestWeight = -1;
        for (let i = 0; i < weekBuckets.length; i++) {
          const capacity = weekBuckets[i].length - alloc[i];
          if (capacity <= 0) continue;
          const weight = capacity / alloc[i];
          if (weight > bestWeight) {
            bestWeight = weight;
            bestI = i;
          }
        }
        if (bestI < 0) break;
        alloc[bestI]++;
        rem--;
      }

      for (let i = 0; i < weekBuckets.length; i++) {
        const bucket = weekBuckets[i];
        const k = alloc[i];
        if (k >= bucket.length) {
          midSelected.push(...bucket);
        } else {
          for (let s = 0; s < k; s++) {
            const start = Math.floor((s * bucket.length) / k);
            const end = Math.max(start + 1, Math.floor(((s + 1) * bucket.length) / k));
            midSelected.push(pickBestFromSlice(bucket.slice(start, end), (e) => getScore(e.item)));
          }
        }
      }
    } else {
      for (let s = 0; s < midCount; s++) {
        const start = Math.floor((s * weekBuckets.length) / midCount);
        const end = Math.max(start + 1, Math.floor(((s + 1) * weekBuckets.length) / midCount));
        const combined = weekBuckets.slice(start, end).flat();
        if (combined.length > 0) {
          midSelected.push(pickBestFromSlice(combined, (e) => getScore(e.item)));
        }
      }
    }
  }

  return [...firstSlice, ...midSelected, ...lastSlice]
    .sort((a, b) => a.idx - b.idx)
    .map((e) => e.item);
}

function parseDateBound(iso: string | undefined, bound: 'from' | 'to'): number | null {
  if (!iso || !iso.trim()) return null;
  const trimmed = iso.trim();
  // If date-only YYYY-MM-DD, interpret in IST so full IST day is included
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = bound === 'from' ? 'T00:00:00.000+05:30' : 'T23:59:59.999+05:30';
    const ms = Date.parse(`${trimmed}${suffix}`);
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : ms;
}

function getSortedMessages(chat: ClawChat): ClawChat['messages'] {
  return [...(chat.messages || [])].sort((a, b) => {
    const ta = Date.parse(a.timestamp || '') || 0;
    const tb = Date.parse(b.timestamp || '') || 0;
    return ta - tb;
  });
}

function expandWordStems(word: string): string[] {
  const w = word.toLowerCase().trim();
  if (!w) return [];
  const out = new Set<string>([w]);

  if (/^[a-z]{3,}$/.test(w)) {
    // Plural -> singular
    if (w.endsWith('ies') && w.length > 4) {
      out.add(`${w.slice(0, -3)}y`);
    } else if (/(?:ches|shes|xes|zes|sses)$/.test(w) && w.length > 4) {
      out.add(w.slice(0, -2));
    } else if (w.endsWith('es') && w.length > 4) {
      out.add(w.slice(0, -1));
      out.add(w.slice(0, -2));
    } else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) {
      out.add(w.slice(0, -1));
    }

    // Singular -> plural
    if (w.endsWith('y') && w.length > 3 && !/[aeiou]y$/.test(w)) {
      out.add(`${w.slice(0, -1)}ies`);
    } else if (/(?:ch|sh|x|z|s)$/.test(w)) {
      out.add(`${w}es`);
    } else {
      out.add(`${w}s`);
    }
  }

  return Array.from(out);
}

interface ExpandedQuery {
  raw: string;
  lower: string;
  digits: string;
  tokenGroups: string[][];
}

function buildExpandedQueries(queries: string[]): ExpandedQuery[] {
  const result: ExpandedQuery[] = [];
  for (const raw of queries || []) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const digits = normalizeDigits(clean);
    const rawTokens = lower
      .split(/[\s,;/|]+/)
      .map((t) => t.replace(/^[^a-z0-9₹]+|[^a-z0-9]+$/g, ''))
      .filter((t) => t.length >= 2);

    const meaningful = rawTokens.filter((t) => !STOP_WORDS.has(t));
    const tokensToUse = meaningful.length > 0 ? meaningful : rawTokens;
    const tokenGroups = tokensToUse.map((t) => expandWordStems(t));

    result.push({ raw: clean, lower, digits, tokenGroups });
  }
  return result;
}

function buildPhonebookMaps(state: ClawWorkspace): {
  phoneToName: Map<string, string>;
  nameToPhones: Map<string, string[]>;
} {
  const phoneToName = new Map<string, string>();
  const nameToPhones = new Map<string, string[]>();

  const register = (name?: string, phone?: string) => {
    const n = String(name || '').trim();
    const p10 = last10(phone);
    if (!n || p10.length < 7) return;
    if (!phoneToName.has(p10)) phoneToName.set(p10, n);
    const key = n.toLowerCase();
    const list = nameToPhones.get(key) || [];
    if (!list.includes(p10)) list.push(p10);
    nameToPhones.set(key, list);
  };

  for (const c of state.contacts || []) {
    register(c.name, c.phone);
  }
  for (const tm of state.teamDirectory || []) {
    register(tm.name, tm.phone);
  }
  for (const ch of state.chats || []) {
    if (!ch.isGroup && ch.phone && ch.name && !/^\+?[\d\s\-()∙•·*]+$/.test(ch.name.trim())) {
      register(ch.name, ch.phone);
    }
  }

  return { phoneToName, nameToPhones };
}

function resolveSenderName(
  msg: ClawChat['messages'][number],
  chat: ClawChat,
  ownerName: string,
  phoneToName?: Map<string, string>
): string {
  if (msg.direction === 'outbound') return ownerName || 'You';
  const rawName = (msg.senderName || '').trim();
  const isRawPhone = !rawName || /^\+?[\d\s\-()∙•·*]+$/.test(rawName);
  const p10 = last10(msg.senderPhone || (isRawPhone ? rawName : ''));
  if (isRawPhone && p10.length >= 7 && phoneToName?.has(p10)) {
    return phoneToName.get(p10)!;
  }
  if (rawName) return rawName;
  if (msg.senderPhone) return `+${normalizeDigits(msg.senderPhone)}`;
  return chat.isGroup ? 'Group member' : chat.name || chat.phone || chat.id;
}

export interface SearchMessageNeighbor {
  direction: 'inbound' | 'outbound';
  senderName: string;
  senderPhone?: string;
  timestampIst: string;
  body: string;
}

export interface SearchMessageHit {
  messageId: string;
  direction: 'inbound' | 'outbound';
  senderName: string;
  senderPhone?: string;
  timestamp: string;
  timestampIst: string;
  body: string;
  contextBefore?: SearchMessageNeighbor;
  contextAfter?: SearchMessageNeighbor;
}

export interface SearchChatResult {
  chatId: string;
  chatName: string;
  savedContactName?: string;
  phone: string;
  isGroup: boolean;
  isPromotional: boolean;
  isTransactional: boolean;
  triage: TriageBucket;
  score: number;
  lastTimestampIst: string;
  matchedOn: string[];
  matches: SearchMessageHit[];
}

export interface SearchWhatsAppResult {
  totalMatchedChats: number;
  returnedChats: number;
  queries: string[];
  results: SearchChatResult[];
}

export function searchWhatsAppMessages(
  state: ClawWorkspace,
  params: {
    queries: string[];
    includePromotional?: boolean;
    includeArchived?: boolean;
    senderFilter?: string;
    phoneFilter?: string;
    direction?: 'all' | 'inbound' | 'outbound';
    dateFromIso?: string;
    dateToIso?: string;
    maxChats?: number;
    maxMessagesPerChat?: number;
  }
): SearchWhatsAppResult {
  const includePromotional = params.includePromotional ?? false;
  const includeArchived = params.includeArchived ?? false;
  const direction = params.direction ?? 'all';
  const maxChats = Math.min(Math.max(1, params.maxChats ?? 10), 50);
  const maxMessagesPerChat = Math.min(Math.max(1, params.maxMessagesPerChat ?? 5), 40);
  const fromMs = parseDateBound(params.dateFromIso, 'from');
  const toMs = parseDateBound(params.dateToIso, 'to');
  const senderFilterLower = (params.senderFilter || '').trim().toLowerCase();
  const senderStems = senderFilterLower ? expandWordStems(senderFilterLower) : [];
  const phoneFilterDigits = normalizeDigits(params.phoneFilter);
  const phoneFilterLast10 = phoneFilterDigits.length >= 10 ? phoneFilterDigits.slice(-10) : phoneFilterDigits;

  const ownerPhone = state.settings.ownerPhone || '';
  const ownerName = state.settings.ownerName || 'You';
  const expandedQueries = buildExpandedQueries(params.queries || []);
  const { phoneToName } = buildPhonebookMaps(state);

  const accessibleChats = getAccessibleChats(state, includeArchived);
  const nowMs = Date.now();
  const scoredResults: SearchChatResult[] = [];

  for (const chat of accessibleChats) {
    const isPromo = isPromotionalChat(chat, ownerPhone);
    if (!includePromotional && isPromo) continue;

    const chatDigits = normalizeDigits(chat.phone || chat.id);
    const chatLast10 = last10(chat.phone || chat.id);
    const savedContactName = chatLast10 ? phoneToName.get(chatLast10) : undefined;
    const chatNameLower = (chat.name || '').toLowerCase();
    const savedNameLower = (savedContactName || '').toLowerCase();

    // Phone filter
    if (phoneFilterLast10) {
      const chatPhoneMatch =
        chatDigits.includes(phoneFilterLast10) ||
        (chatLast10 && chatLast10.endsWith(phoneFilterLast10));
      const anySenderPhoneMatch =
        chatPhoneMatch ||
        (chat.messages || []).some((m) => {
          const sd = normalizeDigits(m.senderPhone);
          return sd.includes(phoneFilterLast10);
        });
      if (!anySenderPhoneMatch) continue;
    }

    // Sender filter (match against chat name, saved contact name, or message senderName)
    const chatMatchesSenderFilter =
      !senderFilterLower ||
      chatNameLower.includes(senderFilterLower) ||
      savedNameLower.includes(senderFilterLower) ||
      senderStems.some((s) => chatNameLower.includes(s) || savedNameLower.includes(s));

    const sortedMsgs = getSortedMessages(chat);

    if (senderFilterLower && !chatMatchesSenderFilter) {
      const hasMatchingSenderMsg = sortedMsgs.some((m) =>
        (m.senderName || '').toLowerCase().includes(senderFilterLower)
      );
      if (!hasMatchingSenderMsg) continue;
    }

    // Evaluate chat-level name / contact / phone matches against queries
    let chatHeaderScore = 0;
    const matchedOn = new Set<string>();

    for (const eq of expandedQueries) {
      if (eq.lower === chatNameLower || (savedNameLower && eq.lower === savedNameLower)) {
        chatHeaderScore += 90;
        matchedOn.add(`exact_contact:${eq.raw}`);
      } else if (
        chatNameLower.includes(eq.lower) ||
        (savedNameLower && savedNameLower.includes(eq.lower))
      ) {
        chatHeaderScore += 50;
        matchedOn.add(`contact:${eq.raw}`);
      } else if (
        eq.tokenGroups.length > 0 &&
        eq.tokenGroups.every((variants) =>
          variants.some((v) => chatNameLower.includes(v) || savedNameLower.includes(v))
        )
      ) {
        chatHeaderScore += 40;
        matchedOn.add(`contact_tokens:${eq.raw}`);
      }

      if (eq.digits.length >= 6 && (chatDigits.includes(eq.digits) || chatLast10.endsWith(eq.digits))) {
        chatHeaderScore += 65;
        matchedOn.add(`phone:${eq.raw}`);
      }
    }

    // Score every message in the chat
    interface ScoredMsg {
      index: number;
      msg: ClawChat['messages'][number];
      score: number;
      tsMs: number;
    }
    const eligibleIndices: ScoredMsg[] = [];
    const matchedMsgs: ScoredMsg[] = [];
    const distinctQueryHitsAcrossChat = new Set<string>();

    for (let i = 0; i < sortedMsgs.length; i++) {
      const m = sortedMsgs[i];
      if (direction !== 'all' && m.direction !== direction) continue;

      const tsMs = Date.parse(m.timestamp || '') || 0;
      if (fromMs !== null && tsMs < fromMs) continue;
      if (toMs !== null && tsMs > toMs) continue;

      if (senderFilterLower && !chatMatchesSenderFilter) {
        const msgSenderLower = (m.senderName || '').toLowerCase();
        if (!msgSenderLower.includes(senderFilterLower)) continue;
      }

      eligibleIndices.push({ index: i, msg: m, score: 0, tsMs });

      if (expandedQueries.length === 0) continue;

      const haystack = `${m.body || ''} ${m.fileName || ''} ${m.senderName || ''}`.toLowerCase();
      const haystackDigits = normalizeDigits(m.body);
      let msgScore = 0;

      for (const eq of expandedQueries) {
        let queryMatched = false;

        if (haystack.includes(eq.lower)) {
          msgScore += 30;
          queryMatched = true;
        }

        if (eq.digits.length >= 6 && haystackDigits.includes(eq.digits)) {
          msgScore += 28;
          queryMatched = true;
        }

        let matchedGroups = 0;
        for (const variants of eq.tokenGroups) {
          if (variants.some((v) => haystack.includes(v))) {
            matchedGroups++;
          }
        }
        if (matchedGroups > 0) {
          msgScore += matchedGroups * 10;
          if (matchedGroups === eq.tokenGroups.length && eq.tokenGroups.length > 1) {
            msgScore += 18;
          }
          queryMatched = true;
        }

        if (queryMatched) {
          distinctQueryHitsAcrossChat.add(eq.raw);
        }
      }

      if (msgScore > 0) {
        // Recency bonus per message
        const ageDays = tsMs > 0 ? Math.max(0, (nowMs - tsMs) / (24 * 60 * 60 * 1000)) : 365;
        const recencyBonus = ageDays <= 1 ? 14 : ageDays <= 7 ? 10 : ageDays <= 30 ? 6 : 2;
        matchedMsgs.push({ index: i, msg: m, score: msgScore + recencyBonus, tsMs });
      }
    }

    // Decide if this chat matched at all
    const hasQuery = expandedQueries.length > 0;
    if (hasQuery && chatHeaderScore === 0 && matchedMsgs.length === 0) continue;
    // If date/direction/sender filters excluded all messages in a chat and there's no eligible message, skip
    if ((fromMs !== null || toMs !== null || direction !== 'all') && eligibleIndices.length === 0) {
      continue;
    }

    if (matchedMsgs.length > 0) {
      for (const q of distinctQueryHitsAcrossChat) matchedOn.add(`body:${q}`);
    }

    // Choose which messages to return for this chat
    let selected: ScoredMsg[];
    if (matchedMsgs.length > 0) {
      selected = matchedMsgs
        .sort((a, b) => b.score - a.score || b.tsMs - a.tsMs)
        .slice(0, maxMessagesPerChat)
        .sort((a, b) => a.tsMs - b.tsMs);
    } else if (
      expandedQueries.length === 0 &&
      fromMs !== null &&
      eligibleIndices.length > maxMessagesPerChat
    ) {
      // Wildcard / date-range scan -> spread across earliest + middle + latest in window
      selected = sampleChronologicallyAcrossRange(
        eligibleIndices,
        maxMessagesPerChat,
        (item) => item.tsMs,
        (item) => scoreMessageSubstantiveness(item.msg)
      );
    } else {
      // Matched via contact/brand name or filter-only search -> return latest eligible messages
      selected = eligibleIndices.slice(-maxMessagesPerChat);
    }

    const bestMsgScore = matchedMsgs.reduce((max, item) => Math.max(max, item.score), 0);
    const multiQueryBonus = distinctQueryHitsAcrossChat.size > 1 ? distinctQueryHitsAcrossChat.size * 15 : 0;
    const latestTs = Date.parse(chat.lastTimestamp || '') || 0;
    const chatAgeDays = latestTs > 0 ? Math.max(0, (nowMs - latestTs) / (24 * 60 * 60 * 1000)) : 365;
    const chatRecencyBonus = chatAgeDays <= 1 ? 16 : chatAgeDays <= 7 ? 11 : chatAgeDays <= 30 ? 6 : 1;

    const totalScore = chatHeaderScore + bestMsgScore + multiQueryBonus + chatRecencyBonus;

    const toNeighbor = (idx: number): SearchMessageNeighbor | undefined => {
      if (idx < 0 || idx >= sortedMsgs.length) return undefined;
      const nb = sortedMsgs[idx];
      return {
        direction: nb.direction,
        senderName: resolveSenderName(nb, chat, ownerName, phoneToName),
        ...(nb.senderPhone ? { senderPhone: nb.senderPhone } : {}),
        timestampIst: formatIstTimestamp(nb.timestamp),
        body: redactSecrets(nb.body || ''),
      };
    };

    const hits: SearchMessageHit[] = selected.map(({ index, msg }) => ({
      messageId: msg.id,
      direction: msg.direction,
      senderName: resolveSenderName(msg, chat, ownerName, phoneToName),
      ...(msg.senderPhone ? { senderPhone: msg.senderPhone } : {}),
      timestamp: msg.timestamp,
      timestampIst: formatIstTimestamp(msg.timestamp),
      body: redactSecrets(msg.body || ''),
      ...(index > 0 ? { contextBefore: toNeighbor(index - 1) } : {}),
      ...(index < sortedMsgs.length - 1 ? { contextAfter: toNeighbor(index + 1) } : {}),
    }));

    scoredResults.push({
      chatId: chat.id,
      chatName: chat.name,
      ...(savedContactName && savedContactName.toLowerCase() !== (chat.name || '').toLowerCase()
        ? { savedContactName }
        : {}),
      phone: chat.phone || '',
      isGroup: Boolean(chat.isGroup),
      isPromotional: isPromo,
      isTransactional: isTransactionalServiceChat(chat),
      triage: chat.triage,
      score: Math.round(totalScore),
      lastTimestampIst: formatIstTimestamp(chat.lastTimestamp),
      matchedOn: Array.from(matchedOn),
      matches: hits,
    });
  }

  scoredResults.sort((a, b) => b.score - a.score);
  const limited = scoredResults.slice(0, maxChats);

  return {
    totalMatchedChats: scoredResults.length,
    returnedChats: limited.length,
    queries: params.queries || [],
    results: limited,
  };
}

export interface ReadThreadMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  senderName: string;
  senderPhone?: string;
  timestamp: string;
  timestampIst: string;
  body: string;
  isVoiceNote?: boolean;
  mediaType?: ClawChat['messages'][number]['mediaType'];
  fileName?: string;
}

export interface ReadThreadResult {
  found: boolean;
  query: string;
  chatId?: string;
  chatName?: string;
  savedContactName?: string;
  phone?: string;
  isGroup?: boolean;
  participants?: string[];
  isPromotional?: boolean;
  isTransactional?: boolean;
  triage?: TriageBucket;
  totalMessages?: number;
  totalMessagesInRange?: number;
  returnedMessages?: number;
  oldestSyncedTimestamp?: string;
  oldestSyncedTimestampIst?: string;
  newestSyncedTimestampIst?: string;
  sampledAcrossRange?: boolean;
  archived?: boolean;
  existsInArchived?: boolean;
  messages?: ReadThreadMessage[];
  suggestions?: Array<{ chatId: string; chatName: string; phone: string }>;
}

function findBestChatMatch(
  state: ClawWorkspace,
  rawQuery: string,
  includeArchived: boolean,
  phoneToName: Map<string, string>
): {
  bestChat: ClawChat | null;
  bestScore: number;
  candidateScores: Array<{ chat: ClawChat; score: number }>;
  qLower: string;
  qLast10: string;
} {
  const accessible = getAccessibleChats(state, includeArchived);
  const qLower = rawQuery.toLowerCase();
  const qDigits = normalizeDigits(rawQuery);
  const qLast10 = qDigits.length >= 10 ? qDigits.slice(-10) : qDigits;

  // Also collect phones from state.contacts whose name matches rawQuery
  const contactMatchedPhones = new Set<string>();
  for (const c of state.contacts || []) {
    const cn = (c.name || '').trim().toLowerCase();
    const cp = last10(c.phone);
    if (!cn || cp.length < 7) continue;
    if (cn === qLower || cn.includes(qLower) || qLower.includes(cn)) {
      contactMatchedPhones.add(cp);
    }
  }

  let bestChat: ClawChat | null = null;
  let bestScore = 0;

  const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
  const candidateScores: Array<{ chat: ClawChat; score: number }> = [];

  for (const chat of accessible) {
    const idLower = (chat.id || '').toLowerCase();
    const nameLower = (chat.name || '').toLowerCase();
    const cLast10 = last10(chat.phone || chat.id);
    const savedName = (cLast10 ? phoneToName.get(cLast10) || '' : '').toLowerCase();
    let score = 0;

    if (idLower === qLower) score = Math.max(score, 100);
    if (qLast10.length >= 7 && cLast10 && (cLast10 === qLast10 || cLast10.endsWith(qLast10))) {
      score = Math.max(score, 98);
    }
    if (nameLower === qLower || (savedName && savedName === qLower)) {
      score = Math.max(score, 95);
    }
    if (cLast10 && contactMatchedPhones.has(cLast10)) {
      score = Math.max(score, savedName === qLower ? 94 : 80);
    }
    if (nameLower.startsWith(qLower) || (savedName && savedName.startsWith(qLower))) {
      score = Math.max(score, 78);
    }
    if (nameLower.includes(qLower) || (savedName && savedName.includes(qLower))) {
      score = Math.max(score, 65);
    }
    if (qTokens.length > 0) {
      const matchedTokens = qTokens.filter((t) => nameLower.includes(t) || savedName.includes(t));
      if (matchedTokens.length === qTokens.length) {
        score = Math.max(score, 62);
      } else if (matchedTokens.length > 0) {
        score = Math.max(score, 25 + matchedTokens.length * 12);
      }
    }

    if (score > 0) {
      // Slight tiebreaker for more recent chats
      const recencyTiebreak = (Date.parse(chat.lastTimestamp || '') || 0) / 1e14;
      const total = score + recencyTiebreak;
      candidateScores.push({ chat, score: total });
      if (total > bestScore) {
        bestScore = total;
        bestChat = chat;
      }
    }
  }

  return { bestChat, bestScore, candidateScores, qLower, qLast10 };
}

export function readWhatsAppThread(
  state: ClawWorkspace,
  params: {
    chatIdOrNameOrPhone: string;
    limit?: number;
    offset?: number;
    dateFromIso?: string;
    dateToIso?: string;
    searchWithin?: string;
    includeArchived?: boolean;
  }
): ReadThreadResult {
  const rawQuery = String(params.chatIdOrNameOrPhone || '').trim();
  const fromMs = parseDateBound(params.dateFromIso, 'from');
  const toMs = parseDateBound(params.dateToIso, 'to');
  const defaultLimit = fromMs !== null ? 150 : 50;
  const limit = Math.min(Math.max(1, params.limit ?? defaultLimit), 300);
  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const includeArchived = Boolean(params.includeArchived);
  const { phoneToName } = buildPhonebookMaps(state);
  const ownerName = state.settings.ownerName || 'You';
  const ownerPhone = state.settings.ownerPhone || '';

  if (!rawQuery) {
    return { found: false, query: rawQuery, suggestions: [] };
  }

  const { bestChat, bestScore, candidateScores, qLower, qLast10 } = findBestChatMatch(
    state,
    rawQuery,
    includeArchived,
    phoneToName
  );

  if (!bestChat || bestScore < 35) {
    const suggestions = candidateScores
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ chat }) => ({
        chatId: chat.id,
        chatName: chat.name,
        phone: chat.phone || '',
      }));
    const existsInArchived =
      !includeArchived &&
      (state.chats || []).some(
        (c) =>
          Boolean(c.archived) &&
          c.permission !== 'blocked' &&
          ((c.name || '').toLowerCase().includes(qLower) ||
            (qLast10.length >= 7 && last10(c.phone || c.id).endsWith(qLast10)))
      );
    return {
      found: false,
      query: rawQuery,
      ...(existsInArchived ? { existsInArchived: true } : {}),
      suggestions,
    };
  }

  const sorted = getSortedMessages(bestChat);
  const oldestSynced = sorted[0];
  const newestSynced = sorted[sorted.length - 1];

  let dateFiltered = sorted;
  if (fromMs !== null || toMs !== null) {
    dateFiltered = sorted.filter((m) => {
      const tsMs = Date.parse(m.timestamp || '') || 0;
      if (fromMs !== null && tsMs < fromMs) return false;
      if (toMs !== null && tsMs > toMs) return false;
      return true;
    });
  }

  let chosen = dateFiltered;

  const searchWithin = (params.searchWithin || '').trim();
  if (searchWithin) {
    const expanded = buildExpandedQueries([searchWithin])[0];
    const matchedIdx = new Set<number>();
    for (let i = 0; i < dateFiltered.length; i++) {
      const hay = `${dateFiltered[i].body || ''} ${dateFiltered[i].fileName || ''} ${dateFiltered[i].senderName || ''}`.toLowerCase();
      const hit =
        hay.includes(expanded.lower) ||
        (expanded.tokenGroups.length > 0 &&
          expanded.tokenGroups.every((variants) => variants.some((v) => hay.includes(v))));
      if (hit) {
        if (i > 0) matchedIdx.add(i - 1);
        matchedIdx.add(i);
        if (i < dateFiltered.length - 1) matchedIdx.add(i + 1);
      }
    }
    chosen = Array.from(matchedIdx)
      .sort((a, b) => a - b)
      .map((idx) => dateFiltered[idx]);
  }

  let sampledAcrossRange = false;
  let sliced: ClawChat['messages'];
  if (offset > 0) {
    if (fromMs !== null) {
      sliced = chosen.slice(offset, offset + limit);
    } else {
      const end = Math.max(0, chosen.length - offset);
      const start = Math.max(0, end - limit);
      sliced = chosen.slice(start, end);
    }
  } else if (chosen.length > limit && fromMs !== null) {
    sliced = sampleChronologicallyAcrossRange(
      chosen,
      limit,
      (m) => Date.parse(m.timestamp || '') || 0,
      scoreMessageSubstantiveness
    );
    sampledAcrossRange = true;
  } else {
    sliced = chosen.slice(-limit);
  }

  const cLast10 = last10(bestChat.phone || bestChat.id);
  const savedContactName = cLast10 ? phoneToName.get(cLast10) : undefined;

  return {
    found: true,
    query: rawQuery,
    chatId: bestChat.id,
    chatName: bestChat.name,
    ...(savedContactName && savedContactName.toLowerCase() !== (bestChat.name || '').toLowerCase()
      ? { savedContactName }
      : {}),
    phone: bestChat.phone || '',
    isGroup: Boolean(bestChat.isGroup),
    ...(bestChat.isGroup && Array.isArray(bestChat.participants) && bestChat.participants.length > 0
      ? { participants: bestChat.participants }
      : {}),
    ...(bestChat.archived ? { archived: true } : {}),
    isPromotional: isPromotionalChat(bestChat, ownerPhone),
    isTransactional: isTransactionalServiceChat(bestChat),
    triage: bestChat.triage,
    totalMessages: sorted.length,
    ...(fromMs !== null || toMs !== null ? { totalMessagesInRange: dateFiltered.length } : {}),
    returnedMessages: sliced.length,
    ...(oldestSynced?.timestamp
      ? {
          oldestSyncedTimestamp: oldestSynced.timestamp,
          oldestSyncedTimestampIst: formatIstTimestamp(oldestSynced.timestamp),
        }
      : {}),
    ...(newestSynced?.timestamp
      ? { newestSyncedTimestampIst: formatIstTimestamp(newestSynced.timestamp) }
      : {}),
    ...(sampledAcrossRange ? { sampledAcrossRange: true } : {}),
    messages: sliced.map((m) => ({
      id: m.id,
      direction: m.direction,
      senderName: resolveSenderName(m, bestChat!, ownerName, phoneToName),
      ...(m.senderPhone ? { senderPhone: m.senderPhone } : {}),
      timestamp: m.timestamp,
      timestampIst: formatIstTimestamp(m.timestamp),
      body: redactSecrets(m.body || ''),
      ...(m.isVoiceNote ? { isVoiceNote: true } : {}),
      ...(m.mediaType ? { mediaType: m.mediaType } : {}),
      ...(m.fileName ? { fileName: m.fileName } : {}),
    })),
  };
}

export interface DigestMessageExcerpt {
  id: string;
  month: string;
  direction: 'inbound' | 'outbound';
  senderName: string;
  senderPhone?: string;
  timestamp: string;
  timestampIst: string;
  body: string;
  fileName?: string;
  mediaType?: ClawChat['messages'][number]['mediaType'];
}

export interface DigestChatEntry {
  chatId: string;
  chatName: string;
  savedContactName?: string;
  phone: string;
  isGroup: boolean;
  archived?: boolean;
  triage: TriageBucket;
  messagesInRange: number;
  totalSyncedMessages: number;
  earliestMessageIst: string;
  latestMessageIst: string;
  oldestSyncedTimestamp?: string;
  oldestSyncedTimestampIst?: string;
  monthlyBreakdown: string;
  monthlyCounts: Array<{ month: string; monthKey: string; count: number }>;
  topSenders?: Array<{ name: string; phone?: string; messageCount: number }>;
  keyExcerpts: DigestMessageExcerpt[];
}

export interface WhatsAppHistoryDigestResult {
  dateFromIso: string;
  dateToIso: string;
  dateRangeIst: string;
  daysBack: number;
  totalChatsInRange: number;
  returnedChats: number;
  totalMessagesInRange: number;
  oldestSyncedOverallTimestamp?: string;
  oldestSyncedOverallIst?: string;
  overallMonthlyBreakdown: string;
  chats: DigestChatEntry[];
}

function selectDigestKeyExcerpts(
  inRange: ClawChat['messages'],
  maxExcerpts: number
): ClawChat['messages'] {
  if (inRange.length <= maxExcerpts) return inRange;

  // Group chronologically by IST month so every single month in the span gets coverage
  const monthBuckets: Array<{
    monthKey: string;
    items: Array<{ msg: ClawChat['messages'][number]; idx: number; tsMs: number }>;
  }> = [];
  const monthMap = new Map<string, number>();

  for (let i = 0; i < inRange.length; i++) {
    const msg = inRange[i];
    const tsMs = Date.parse(msg.timestamp || '') || 0;
    const { monthKey } = getIstMonthInfo(msg.timestamp);
    const existingIdx = monthMap.get(monthKey);
    if (existingIdx !== undefined) {
      monthBuckets[existingIdx].items.push({ msg, idx: i, tsMs });
    } else {
      monthMap.set(monthKey, monthBuckets.length);
      monthBuckets.push({ monthKey, items: [{ msg, idx: i, tsMs }] });
    }
  }

  const picked: Array<{ msg: ClawChat['messages'][number]; idx: number }> = [];

  if (monthBuckets.length <= maxExcerpts) {
    // Give every month at least 1 slot (and 2+ when budget permits), then distribute rest by volume
    const alloc = monthBuckets.map(() => 1);
    let rem = maxExcerpts - monthBuckets.length;
    while (rem > 0) {
      let bestM = -1;
      let bestWeight = -1;
      for (let m = 0; m < monthBuckets.length; m++) {
        const cap = monthBuckets[m].items.length - alloc[m];
        if (cap <= 0) continue;
        const weight = cap / alloc[m];
        if (weight > bestWeight) {
          bestWeight = weight;
          bestM = m;
        }
      }
      if (bestM < 0) break;
      alloc[bestM]++;
      rem--;
    }

    for (let m = 0; m < monthBuckets.length; m++) {
      const mItems = monthBuckets[m].items;
      const k = alloc[m];
      if (k >= mItems.length) {
        picked.push(...mItems);
        continue;
      }

      // Within each month, group by 7-day IST weeks so every active week gets a substantive excerpt
      const weeks: Array<typeof mItems> = [];
      const weekMap = new Map<number, number>();
      for (const entry of mItems) {
        const wk = entry.tsMs > 0 ? Math.floor((entry.tsMs + 19800_000) / (7 * 86400_000)) : 0;
        const wIdx = weekMap.get(wk);
        if (wIdx !== undefined) {
          weeks[wIdx].push(entry);
        } else {
          weekMap.set(wk, weeks.length);
          weeks.push([entry]);
        }
      }

      if (weeks.length <= k) {
        const wAlloc = weeks.map(() => 1);
        let wRem = k - weeks.length;
        while (wRem > 0) {
          let bestW = -1;
          let bestWeight = -1;
          for (let w = 0; w < weeks.length; w++) {
            const cap = weeks[w].length - wAlloc[w];
            if (cap <= 0) continue;
            const weight = cap / wAlloc[w];
            if (weight > bestWeight) {
              bestWeight = weight;
              bestW = w;
            }
          }
          if (bestW < 0) break;
          wAlloc[bestW]++;
          wRem--;
        }
        for (let w = 0; w < weeks.length; w++) {
          const wItems = weeks[w];
          const wkSlots = wAlloc[w];
          if (wkSlots >= wItems.length) {
            picked.push(...wItems);
          } else {
            for (let s = 0; s < wkSlots; s++) {
              const start = Math.floor((s * wItems.length) / wkSlots);
              const end = Math.max(start + 1, Math.floor(((s + 1) * wItems.length) / wkSlots));
              picked.push(
                pickBestFromSlice(wItems.slice(start, end), (e) =>
                  scoreMessageSubstantiveness(e.msg)
                )
              );
            }
          }
        }
      } else {
        for (let s = 0; s < k; s++) {
          const start = Math.floor((s * weeks.length) / k);
          const end = Math.max(start + 1, Math.floor(((s + 1) * weeks.length) / k));
          const pool = weeks.slice(start, end).flat();
          if (pool.length > 0) {
            picked.push(pickBestFromSlice(pool, (e) => scoreMessageSubstantiveness(e.msg)));
          }
        }
      }
    }
  } else {
    for (let s = 0; s < maxExcerpts; s++) {
      const start = Math.floor((s * monthBuckets.length) / maxExcerpts);
      const end = Math.max(start + 1, Math.floor(((s + 1) * monthBuckets.length) / maxExcerpts));
      const pool = monthBuckets.slice(start, end).flatMap((mb) => mb.items);
      if (pool.length > 0) {
        picked.push(pickBestFromSlice(pool, (e) => scoreMessageSubstantiveness(e.msg)));
      }
    }
  }

  return picked.sort((a, b) => a.idx - b.idx).map((p) => p.msg);
}

export function buildWhatsAppHistoryDigest(
  state: ClawWorkspace,
  params: {
    daysBack?: number;
    dateFromIso?: string;
    dateToIso?: string;
    chatNameOrPhone?: string;
    includeGroups?: boolean;
    includeArchived?: boolean;
    includePromotional?: boolean;
    maxChats?: number;
  } = {}
): WhatsAppHistoryDigestResult {
  const nowMs = Date.now();
  const daysBack = Math.min(Math.max(1, params.daysBack ?? 60), 365);
  const toMs = parseDateBound(params.dateToIso, 'to') ?? nowMs;
  const fromMs = parseDateBound(params.dateFromIso, 'from') ?? toMs - daysBack * 86400_000;
  const includeGroups = params.includeGroups ?? true;
  const includeArchived = params.includeArchived ?? false;
  const includePromotional = params.includePromotional ?? false;
  const maxChats = Math.min(Math.max(1, params.maxChats ?? 25), 60);
  const targetQuery = String(params.chatNameOrPhone || '').trim();

  const ownerPhone = state.settings.ownerPhone || '';
  const ownerName = state.settings.ownerName || 'You';
  const { phoneToName } = buildPhonebookMaps(state);

  let candidateChats = getAccessibleChats(state, includeArchived);
  if (targetQuery) {
    const match = findBestChatMatch(state, targetQuery, includeArchived, phoneToName);
    candidateChats = match.bestChat && match.bestScore >= 35 ? [match.bestChat] : [];
  }

  let oldestOverallMs = Infinity;
  let oldestOverallIso: string | undefined;
  let totalMessagesInRange = 0;
  const overallMonthTotals = new Map<string, { month: string; monthKey: string; count: number }>();

  const scoredEntries: Array<{ entry: DigestChatEntry; rankScore: number; latestMs: number }> = [];

  for (const chat of candidateChats) {
    const isPromo = isPromotionalChat(chat, ownerPhone);
    if (!includePromotional && isPromo) continue;
    if (!includeGroups && chat.isGroup) continue;

    const sorted = getSortedMessages(chat);
    if (sorted.length > 0) {
      const oldestTs = Date.parse(sorted[0].timestamp || '');
      if (!Number.isNaN(oldestTs) && oldestTs < oldestOverallMs) {
        oldestOverallMs = oldestTs;
        oldestOverallIso = sorted[0].timestamp;
      }
    }

    const inRange = sorted.filter((m) => {
      const tsMs = Date.parse(m.timestamp || '') || 0;
      return tsMs >= fromMs && tsMs <= toMs;
    });
    if (inRange.length === 0) continue;

    totalMessagesInRange += inRange.length;

    // Monthly breakdown per chat + overall rollup
    const monthTotals = new Map<string, { month: string; monthKey: string; count: number }>();
    for (const m of inRange) {
      const { monthKey, monthLabel } = getIstMonthInfo(m.timestamp);
      const cur = monthTotals.get(monthKey);
      if (cur) cur.count++;
      else monthTotals.set(monthKey, { month: monthLabel, monthKey, count: 1 });

      const ov = overallMonthTotals.get(monthKey);
      if (ov) ov.count++;
      else overallMonthTotals.set(monthKey, { month: monthLabel, monthKey, count: 1 });
    }
    const monthlyCounts = Array.from(monthTotals.values()).sort((a, b) =>
      a.monthKey.localeCompare(b.monthKey)
    );
    const monthlyBreakdown = monthlyCounts.map((mc) => `${mc.month}: ${mc.count} msgs`).join(', ');

    // Top group senders with resolved names & phones
    let topSenders: Array<{ name: string; phone?: string; messageCount: number }> | undefined;
    if (chat.isGroup) {
      const senderMap = new Map<string, { name: string; phone?: string; messageCount: number }>();
      for (const m of inRange) {
        const resolvedName = resolveSenderName(m, chat, ownerName, phoneToName);
        const p10 = last10(m.senderPhone);
        const key =
          m.direction === 'outbound'
            ? '__owner__'
            : p10.length >= 7
              ? `p:${p10}`
              : `n:${resolvedName.toLowerCase()}`;
        const existing = senderMap.get(key);
        if (!existing) {
          senderMap.set(key, {
            name: resolvedName,
            ...(m.senderPhone ? { phone: m.senderPhone } : {}),
            messageCount: 1,
          });
        } else {
          existing.messageCount++;
          if (!existing.phone && m.senderPhone) existing.phone = m.senderPhone;
          if (
            /^\+?[\d\s\-()∙•·*]+$/.test(existing.name) &&
            !/^\+?[\d\s\-()∙•·*]+$/.test(resolvedName)
          ) {
            existing.name = resolvedName;
          }
        }
      }
      topSenders = Array.from(senderMap.values())
        .sort((a, b) => b.messageCount - a.messageCount)
        .slice(0, 8);
    }

    // Select 6–12 chronologically distributed substantive key excerpts across every month/week
    const targetExcerptCount = targetQuery
      ? 12
      : inRange.length >= 60
        ? 12
        : inRange.length >= 30
          ? 10
          : inRange.length >= 15
            ? 8
            : 6;
    const pickedExcerpts = selectDigestKeyExcerpts(inRange, targetExcerptCount);

    const keyExcerpts: DigestMessageExcerpt[] = pickedExcerpts.map((m) => ({
      id: m.id,
      month: getIstMonthInfo(m.timestamp).monthLabel,
      direction: m.direction,
      senderName: resolveSenderName(m, chat, ownerName, phoneToName),
      ...(m.senderPhone ? { senderPhone: m.senderPhone } : {}),
      timestamp: m.timestamp,
      timestampIst: formatIstTimestamp(m.timestamp),
      body: redactSecrets(m.body || '').slice(0, 280),
      ...(m.fileName ? { fileName: m.fileName } : {}),
      ...(m.mediaType ? { mediaType: m.mediaType } : {}),
    }));

    const latestMs = Date.parse(inRange[inRange.length - 1].timestamp || '') || 0;
    const ageDays = latestMs > 0 ? Math.max(0, (toMs - latestMs) / 86400_000) : daysBack;
    const recencyScore = ageDays <= 2 ? 25 : ageDays <= 7 ? 18 : ageDays <= 21 ? 11 : ageDays <= 45 ? 6 : 2;
    const volumeScore = Math.log2(inRange.length + 1) * 20;
    const rankScore = volumeScore + recencyScore;

    const cLast10 = last10(chat.phone || chat.id);
    const savedContactName = cLast10 ? phoneToName.get(cLast10) : undefined;

    scoredEntries.push({
      rankScore,
      latestMs,
      entry: {
        chatId: chat.id,
        chatName: chat.name,
        ...(savedContactName && savedContactName.toLowerCase() !== (chat.name || '').toLowerCase()
          ? { savedContactName }
          : {}),
        phone: chat.phone || '',
        isGroup: Boolean(chat.isGroup),
        ...(chat.archived ? { archived: true } : {}),
        triage: chat.triage,
        messagesInRange: inRange.length,
        totalSyncedMessages: sorted.length,
        earliestMessageIst: formatIstTimestamp(inRange[0].timestamp),
        latestMessageIst: formatIstTimestamp(inRange[inRange.length - 1].timestamp),
        ...(sorted[0]?.timestamp
          ? {
              oldestSyncedTimestamp: sorted[0].timestamp,
              oldestSyncedTimestampIst: formatIstTimestamp(sorted[0].timestamp),
            }
          : {}),
        monthlyBreakdown,
        monthlyCounts,
        ...(topSenders && topSenders.length > 0 ? { topSenders } : {}),
        keyExcerpts,
      },
    });
  }

  scoredEntries.sort((a, b) => b.rankScore - a.rankScore || b.latestMs - a.latestMs);
  const limitedChats = scoredEntries.slice(0, maxChats).map((s) => s.entry);
  const overallMonthlyBreakdown = Array.from(overallMonthTotals.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((mc) => `${mc.month}: ${mc.count} msgs`)
    .join(', ');

  return {
    dateFromIso: new Date(fromMs).toISOString(),
    dateToIso: new Date(toMs).toISOString(),
    dateRangeIst: `${formatIstDateOnly(new Date(fromMs))} to ${formatIstDateOnly(new Date(toMs))} (IST)`,
    daysBack,
    totalChatsInRange: scoredEntries.length,
    returnedChats: limitedChats.length,
    totalMessagesInRange,
    ...(oldestOverallIso
      ? {
          oldestSyncedOverallTimestamp: oldestOverallIso,
          oldestSyncedOverallIst: formatIstTimestamp(oldestOverallIso),
        }
      : {}),
    overallMonthlyBreakdown,
    chats: limitedChats,
  };
}

export interface RecentChatSummary {
  chatId: string;
  chatName: string;
  phone: string;
  isGroup: boolean;
  participantsCount?: number;
  lastSenderName?: string;
  lastSenderPhone?: string;
  triage: TriageBucket;
  isPromotional: boolean;
  isTransactional: boolean;
  lastDirection: 'inbound' | 'outbound';
  lastTimestamp: string;
  lastTimestampIst: string;
  lastMessage: string;
  messageCount: number;
}

export function listRecentWhatsAppChats(
  state: ClawWorkspace,
  params: {
    filter?: 'all' | 'needs_you' | 'waiting' | 'later' | 'groups' | 'transactional_and_promo' | 'archived';
    includeArchived?: boolean;
    dateFromIso?: string;
    dateToIso?: string;
    limit?: number;
  } = {}
): {
  filter: string;
  totalMatching: number;
  returned: number;
  chats: RecentChatSummary[];
} {
  const filter = params.filter ?? 'all';
  const includeArchived = Boolean(params.includeArchived) || filter === 'archived';
  const limit = Math.min(Math.max(1, params.limit ?? 25), 100);
  const fromMs = parseDateBound(params.dateFromIso, 'from');
  const toMs = parseDateBound(params.dateToIso, 'to');
  const ownerPhone = state.settings.ownerPhone || '';
  const ownerName = state.settings.ownerName || 'You';
  const { phoneToName } = buildPhonebookMaps(state);

  const accessible = getAccessibleChats(state, includeArchived);
  const matching: RecentChatSummary[] = [];

  for (const chat of accessible) {
    const isPromo = isPromotionalChat(chat, ownerPhone);
    const isTrans = isTransactionalServiceChat(chat);

    if (filter === 'archived') {
      if (!chat.archived) continue;
    } else if (!includeArchived && chat.archived) {
      continue;
    }

    if (filter === 'all' && isPromo) continue;
    if (filter === 'needs_you' && (chat.triage !== 'needs_you' || isPromo)) continue;
    if (filter === 'waiting' && (chat.triage !== 'waiting' || isPromo)) continue;
    if (filter === 'later' && (chat.triage !== 'later' || isPromo)) continue;
    if (filter === 'groups' && !chat.isGroup) continue;
    if (filter === 'transactional_and_promo' && !isPromo && !isTrans) continue;

    if (fromMs !== null || toMs !== null) {
      const lastMs = Date.parse(chat.lastTimestamp || '') || 0;
      const lastInRange =
        (fromMs === null || lastMs >= fromMs) && (toMs === null || lastMs <= toMs);
      const anyMsgInRange =
        lastInRange ||
        (chat.messages || []).some((m) => {
          const t = Date.parse(m.timestamp || '') || 0;
          return (fromMs === null || t >= fromMs) && (toMs === null || t <= toMs);
        });
      if (!anyMsgInRange) continue;
    }

    const sortedMsgs = getSortedMessages(chat);
    const latestMsg = sortedMsgs[sortedMsgs.length - 1];
    const lastSenderName =
      chat.isGroup && latestMsg
        ? resolveSenderName(latestMsg, chat, ownerName, phoneToName)
        : undefined;
    const lastSenderPhone = chat.isGroup && latestMsg?.senderPhone ? latestMsg.senderPhone : undefined;

    matching.push({
      chatId: chat.id,
      chatName: chat.name,
      phone: chat.phone || '',
      isGroup: Boolean(chat.isGroup),
      ...(chat.isGroup && Array.isArray(chat.participants) ? { participantsCount: chat.participants.length } : {}),
      ...(lastSenderName ? { lastSenderName } : {}),
      ...(lastSenderPhone ? { lastSenderPhone } : {}),
      triage: chat.triage,
      isPromotional: isPromo,
      isTransactional: isTrans,
      lastDirection: chat.lastDirection,
      lastTimestamp: chat.lastTimestamp,
      lastTimestampIst: formatIstTimestamp(chat.lastTimestamp),
      lastMessage: redactSecrets(chat.lastMessage || '').slice(0, 200),
      messageCount: (chat.messages || []).length,
    });
  }

  matching.sort(
    (a, b) => (Date.parse(b.lastTimestamp || '') || 0) - (Date.parse(a.lastTimestamp || '') || 0)
  );

  const sliced = matching.slice(0, limit);
  return {
    filter,
    totalMatching: matching.length,
    returned: sliced.length,
    chats: sliced,
  };
}

export interface DirectoryContactEntry {
  name: string;
  phone: string;
  email?: string;
  role?: string;
  skills?: string[];
  chatId?: string;
  isGroup?: boolean;
  sources: string[];
}

export interface DirectoryLookupResult {
  query: string;
  owner?: {
    ownerName: string;
    ownerPhone: string;
    authorizedPhones: { phone: string; name: string; role: 'Owner' | 'Team' }[];
  };
  totalMatches: number;
  contacts: DirectoryContactEntry[];
}

export function lookupDirectoryContacts(
  state: ClawWorkspace,
  query?: string,
  limit = 20
): DirectoryLookupResult {
  const q = String(query || '').trim();
  const qLower = q.toLowerCase();
  const qDigits = normalizeDigits(q);
  const maxResults = Math.min(Math.max(1, limit), 100);

  const asksForOwner =
    !q ||
    /\b(my|own|self|owner|me|mine|authorized|whatsapp\s+number|phone\s+number)\b/i.test(qLower) ||
    Boolean(state.settings.ownerName && state.settings.ownerName.toLowerCase().includes(qLower)) ||
    Boolean(
      qDigits.length >= 6 &&
        normalizeDigits(state.settings.ownerPhone).includes(qDigits)
    );

  const mergedByKey = new Map<string, DirectoryContactEntry>();

  const upsert = (entry: {
    name: string;
    phone?: string;
    email?: string;
    role?: string;
    skills?: string[];
    chatId?: string;
    isGroup?: boolean;
    source: string;
  }) => {
    const cleanName = (entry.name || '').trim();
    const cleanPhone = normalizeDigits(entry.phone);
    const key =
      cleanPhone.length >= 7
        ? `p:${last10(cleanPhone)}`
        : entry.chatId
          ? `c:${entry.chatId}`
          : `n:${cleanName.toLowerCase()}`;

    const existing = mergedByKey.get(key);
    if (!existing) {
      mergedByKey.set(key, {
        name: cleanName || cleanPhone || entry.chatId || 'Unknown',
        phone: cleanPhone,
        ...(entry.email ? { email: entry.email } : {}),
        ...(entry.role ? { role: entry.role } : {}),
        ...(entry.skills && entry.skills.length > 0 ? { skills: entry.skills } : {}),
        ...(entry.chatId ? { chatId: entry.chatId } : {}),
        ...(entry.isGroup !== undefined ? { isGroup: entry.isGroup } : {}),
        sources: [entry.source],
      });
      return;
    }

    // Prefer non-numeric human name over raw phone string
    if (cleanName && /^\+?[\d\s\-()]+$/.test(existing.name) && !/^\+?[\d\s\-()]+$/.test(cleanName)) {
      existing.name = cleanName;
    }
    if (!existing.phone && cleanPhone) existing.phone = cleanPhone;
    if (!existing.email && entry.email) existing.email = entry.email;
    if (!existing.role && entry.role) existing.role = entry.role;
    if (!existing.skills && entry.skills?.length) existing.skills = entry.skills;
    if (!existing.chatId && entry.chatId) existing.chatId = entry.chatId;
    if (existing.isGroup === undefined && entry.isGroup !== undefined) existing.isGroup = entry.isGroup;
    if (!existing.sources.includes(entry.source)) existing.sources.push(entry.source);
  };

  // 1. Team directory (highest priority metadata)
  for (const tm of state.teamDirectory || []) {
    upsert({
      name: tm.name,
      phone: tm.phone,
      email: tm.email,
      role: tm.role,
      skills: tm.skills,
      source: 'teamDirectory',
    });
  }

  // 2. Saved phonebook contacts
  for (const c of state.contacts || []) {
    upsert({
      name: c.name,
      phone: c.phone,
      email: c.email,
      source: 'contacts',
    });
  }

  // 3. Accessible (non-blocked, non-archived) WhatsApp chats
  for (const chat of getAccessibleChats(state)) {
    upsert({
      name: chat.name,
      phone: chat.phone,
      chatId: chat.id,
      isGroup: chat.isGroup,
      source: 'chats',
    });
  }

  const expanded = q ? buildExpandedQueries([q])[0] : null;
  const scored: Array<{ entry: DirectoryContactEntry; score: number }> = [];

  for (const entry of mergedByKey.values()) {
    if (!expanded) {
      const base = entry.sources.includes('teamDirectory')
        ? 30
        : entry.sources.includes('contacts')
          ? 20
          : 10;
      scored.push({ entry, score: base });
      continue;
    }

    const nameLower = entry.name.toLowerCase();
    const emailLower = (entry.email || '').toLowerCase();
    const roleLower = (entry.role || '').toLowerCase();
    const skillsLower = (entry.skills || []).join(' ').toLowerCase();
    const entryDigits = normalizeDigits(entry.phone);

    let score = 0;
    if (nameLower === qLower) score += 100;
    else if (nameLower.startsWith(qLower)) score += 75;
    else if (nameLower.includes(qLower)) score += 55;

    if (qDigits.length >= 4 && entryDigits.includes(qDigits)) score += 85;
    if (emailLower && emailLower.includes(qLower)) score += 60;
    if (roleLower && roleLower.includes(qLower)) score += 45;
    if (skillsLower && skillsLower.includes(qLower)) score += 40;

    if (score === 0 && expanded.tokenGroups.length > 0) {
      const combined = `${nameLower} ${emailLower} ${roleLower} ${skillsLower}`;
      const hits = expanded.tokenGroups.filter((variants) =>
        variants.some((v) => combined.includes(v))
      ).length;
      if (hits === expanded.tokenGroups.length) score += 50;
      else if (hits > 0) score += hits * 15;
    }

    if (score > 0) {
      if (entry.sources.includes('teamDirectory')) score += 8;
      if (entry.sources.includes('contacts')) score += 5;
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
  const contacts = scored.slice(0, maxResults).map((s) => s.entry);

  return {
    query: q,
    ...(asksForOwner
      ? {
          owner: {
            ownerName: state.settings.ownerName,
            ownerPhone: state.settings.ownerPhone,
            authorizedPhones: state.settings.authorizedPhones || [],
          },
        }
      : {}),
    totalMatches: scored.length,
    contacts,
  };
}

export interface WorkspaceKnowledgeHit {
  source:
    | 'wiki'
    | 'meetingContexts'
    | 'missions'
    | 'matters'
    | 'chatNotes'
    | 'approvals'
    | 'reminders'
    | 'userFacts';
  id: string;
  title: string;
  snippet: string;
  timestamp?: string;
  score: number;
  meta?: Record<string, unknown>;
}

const ALL_KNOWLEDGE_SOURCES = new Set([
  'wiki',
  'meetingContexts',
  'missions',
  'matters',
  'chatNotes',
  'approvals',
  'reminders',
  'userFacts',
]);

function normalizeKnowledgeSource(s: string): string {
  const k = s.trim().toLowerCase();
  if (k === 'wiki') return 'wiki';
  if (k === 'meetingcontexts' || k === 'meetings' || k === 'meeting') return 'meetingContexts';
  if (k === 'missions' || k === 'mission') return 'missions';
  if (k === 'matters' || k === 'matter') return 'matters';
  if (k === 'chatnotes' || k === 'notes' || k === 'chat_notes') return 'chatNotes';
  if (k === 'approvals' || k === 'approval' || k === 'drafts') return 'approvals';
  if (k === 'reminders' || k === 'reminder') return 'reminders';
  if (k === 'userfacts' || k === 'facts' || k === 'user_facts' || k === 'memory') return 'userFacts';
  return s;
}

function scoreTextAgainstQuery(text: string, expanded: ExpandedQuery | null): number {
  if (!expanded) return 10;
  const hay = (text || '').toLowerCase();
  if (!hay) return 0;
  let score = 0;
  if (hay.includes(expanded.lower)) score += 40;
  if (expanded.digits.length >= 6 && normalizeDigits(hay).includes(expanded.digits)) score += 30;
  let matchedGroups = 0;
  for (const variants of expanded.tokenGroups) {
    if (variants.some((v) => hay.includes(v))) matchedGroups++;
  }
  if (matchedGroups > 0) {
    score += matchedGroups * 12;
    if (matchedGroups === expanded.tokenGroups.length && expanded.tokenGroups.length > 1) {
      score += 18;
    }
  }
  return score;
}

export function searchWorkspaceKnowledge(
  state: ClawWorkspace,
  params: {
    query?: string;
    sources?: string[];
  } = {}
): {
  query: string;
  searchedSources: string[];
  totalHits: number;
  hits: WorkspaceKnowledgeHit[];
} {
  const q = String(params.query || '').trim();
  const expanded = q ? buildExpandedQueries([q])[0] : null;
  const requested =
    Array.isArray(params.sources) && params.sources.length > 0
      ? new Set(params.sources.map(normalizeKnowledgeSource).filter((s) => ALL_KNOWLEDGE_SOURCES.has(s)))
      : ALL_KNOWLEDGE_SOURCES;

  const blockedChatIds = getBlockedOrArchivedChatIds(state);
  const accessibleChatById = new Map<string, ClawChat>();
  for (const c of getAccessibleChats(state)) {
    accessibleChatById.set(c.id, c);
  }

  const hits: WorkspaceKnowledgeHit[] = [];

  if (requested.has('userFacts')) {
    for (const f of state.userFacts || []) {
      const fullText = `${f.key} ${f.value} ${f.source}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'userFacts',
          id: f.id,
          title: f.key,
          snippet: redactSecrets(`${f.key}: ${f.value}`),
          timestamp: f.updatedAt,
          score: score + 15,
          meta: { source: f.source },
        });
      }
    }
  }

  if (requested.has('wiki')) {
    for (const w of state.wiki || []) {
      const fullText = `${w.title} ${w.category} ${(w.tags || []).join(' ')} ${w.content} ${w.url || ''}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'wiki',
          id: w.id,
          title: w.title,
          snippet: redactSecrets(w.content || '').slice(0, 260),
          timestamp: w.createdAt,
          score,
          meta: { category: w.category, tags: w.tags, url: w.url },
        });
      }
    }
  }

  if (requested.has('meetingContexts')) {
    for (const m of state.meetingContexts || []) {
      const commitmentsStr = (m.commitments || [])
        .map((c) => `${c.owner}: ${c.task}${c.deadline ? ` (${c.deadline})` : ''}`)
        .join('; ');
      const fullText = `${m.title} ${m.clientName || ''} ${(m.participants || []).join(' ')} ${m.summary} ${commitmentsStr} ${m.transcript}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'meetingContexts',
          id: m.id,
          title: m.title,
          snippet: redactSecrets(`${m.summary}${commitmentsStr ? ` | Commitments: ${commitmentsStr}` : ''}`).slice(0, 300),
          timestamp: m.createdAt,
          score,
          meta: { source: m.source, clientName: m.clientName, participants: m.participants },
        });
      }
    }
  }

  if (requested.has('missions')) {
    for (const m of state.missions || []) {
      const logStr = (m.log || []).slice(-3).map((l) => l.note).join(' | ');
      const fullText = `${m.title} ${m.goal} ${m.targetName} ${m.targetPhone} ${m.status} ${m.deadlineIst} ${logStr}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'missions',
          id: m.id,
          title: `${m.title} (${m.targetName})`,
          snippet: redactSecrets(`Goal: ${m.goal} | Status: ${m.status} | Deadline: ${m.deadlineIst}`).slice(0, 260),
          timestamp: m.lastActionAt || m.createdAt,
          score,
          meta: { status: m.status, targetName: m.targetName, targetPhone: m.targetPhone },
        });
      }
    }
  }

  if (requested.has('matters')) {
    for (const mt of state.matters || []) {
      if (mt.chatId && blockedChatIds.has(mt.chatId)) continue;
      const fullText = `${mt.title} ${mt.summary} ${mt.chatName} ${mt.bucket} ${mt.dueLabel || ''}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'matters',
          id: mt.id,
          title: `${mt.title} (${mt.chatName})`,
          snippet: redactSecrets(mt.summary || '').slice(0, 240),
          timestamp: mt.updatedAt,
          score,
          meta: { bucket: mt.bucket, done: mt.done, chatId: mt.chatId, dueLabel: mt.dueLabel },
        });
      }
    }
  }

  if (requested.has('chatNotes')) {
    for (const [chatId, note] of Object.entries(state.chatNotes || {})) {
      if (blockedChatIds.has(chatId)) continue;
      const chatName = accessibleChatById.get(chatId)?.name || chatId;
      const fullText = `${chatName} ${chatId} ${note}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'chatNotes',
          id: chatId,
          title: `Note on ${chatName}`,
          snippet: redactSecrets(note || '').slice(0, 260),
          score,
          meta: { chatId, chatName },
        });
      }
    }
  }

  if (requested.has('approvals')) {
    for (const a of state.approvals || []) {
      const fullText = `${a.targetName} ${a.targetPhone} ${a.targetEmail || ''} ${a.subject || ''} ${a.message} ${a.reason} ${a.status}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'approvals',
          id: a.id,
          title: `Draft to ${a.targetName} [${a.status}]`,
          snippet: redactSecrets(`${a.message} (${a.reason})`).slice(0, 240),
          timestamp: a.createdAt,
          score,
          meta: { status: a.status, channel: a.channel || 'whatsapp', targetPhone: a.targetPhone },
        });
      }
    }
  }

  if (requested.has('reminders')) {
    for (const r of state.reminders || []) {
      const fullText = `${r.message} ${r.targetName || ''} ${r.targetPhone || ''} ${r.dueLabelIst} ${r.status} ${r.kind}`;
      const score = scoreTextAgainstQuery(fullText, expanded);
      if (score > 0) {
        hits.push({
          source: 'reminders',
          id: r.id,
          title: `${r.kind === 'scheduled_whatsapp' ? `Scheduled WA to ${r.targetName || r.targetPhone}` : 'Self Reminder'} (${r.dueLabelIst})`,
          snippet: redactSecrets(r.message || '').slice(0, 240),
          timestamp: r.dueAtIso,
          score,
          meta: { status: r.status, dueLabelIst: r.dueLabelIst, kind: r.kind },
        });
      }
    }
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0);
  });

  const capped = hits.slice(0, 30);
  return {
    query: q,
    searchedSources: Array.from(requested),
    totalHits: hits.length,
    hits: capped,
  };
}

export interface RankedNeedsYouItem {
  chatId: string;
  chatName: string;
  phone: string;
  isGroup: boolean;
  score: number;
  reasons: string[];
  lastTimestamp: string;
  lastTimestampIst: string;
  lastMessage: string;
  recentInboundCount: number;
  commitmentNote?: string;
}

const QUESTION_SIGNAL_REGEX =
  /\?|\b(can\s+you|could\s+you|would\s+you|will\s+you|please|pls|plz|let\s+me\s+know|confirm|revert|update|share|send|when|where|how\s+much|status|available)\b/i;

const URGENCY_SIGNAL_REGEX =
  /\b(urgent|asap|immediately|today|eod|deadline|call\s+me|call\s+back|missed\s+call|waiting|pending|stuck|issue|problem|blocked|important|priority|tomorrow)\b/i;

const RUPEE_DEAL_SIGNAL_REGEX =
  /₹|\brs\.?\s*\d|\binr\b|\b\d+(?:\.\d+)?\s*(?:k|lakh|lakhs|cr|crore)\b|\b(payment|invoice|quote|quotation|proposal|pricing|price|budget|advance|transfer|upi|paid|pay|bill|retainer|deal|client)\b/i;

export function rankTopNeedsYou(
  state: ClawWorkspace,
  limit = 5
): {
  totalNeedsYou: number;
  returned: number;
  items: RankedNeedsYouItem[];
} {
  const maxItems = Math.min(Math.max(1, limit), 25);
  const ownerPhone = state.settings.ownerPhone || '';
  const ownerFirstName = (state.settings.ownerName || '').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const nowMs = Date.now();
  const accessible = getAccessibleChats(state);

  const candidates: RankedNeedsYouItem[] = [];

  for (const chat of accessible) {
    if (chat.triage !== 'needs_you') continue;
    if (chat.taskDone) continue;
    if (chat.snoozedUntil && Date.parse(chat.snoozedUntil) > nowMs) continue;
    if (isPromotionalChat(chat, ownerPhone)) continue;
    if (isTransactionalServiceChat(chat)) continue;

    const sorted = getSortedMessages(chat);
    const hasOwnerReplied = sorted.some((m) => m.direction === 'outbound');
    // Always exclude automated CRM / QWAI lead-alert bot feeds from human needs_you replies
    if (isBusinessLeadAlertChat(chat.name, chat.phone, chat.lastMessage)) {
      continue;
    }

    const lastBody = (chat.lastMessage || sorted[sorted.length - 1]?.body || '').trim();
    if (!lastBody) continue;

    // Count consecutive inbound messages at the end of the thread
    let recentInboundCount = 0;
    const recentInboundTexts: string[] = [];
    for (let i = sorted.length - 1; i >= 0 && recentInboundCount < 5; i--) {
      if (sorted[i].direction === 'inbound') {
        recentInboundCount++;
        recentInboundTexts.push(sorted[i].body || '');
      } else {
        break;
      }
    }
    const combinedInbound = [lastBody, ...recentInboundTexts].join(' ');

    let score = 0;
    const reasons: string[] = [];

    // 1. Recency score
    const tsMs = Date.parse(chat.lastTimestamp || sorted[sorted.length - 1]?.timestamp || '') || 0;
    const ageHours = tsMs > 0 ? Math.max(0, (nowMs - tsMs) / (60 * 60 * 1000)) : 24 * 365;
    if (ageHours <= 2) {
      score += 45;
      reasons.push('very_recent(<2h)');
    } else if (ageHours <= 12) {
      score += 36;
      reasons.push('recent(<12h)');
    } else if (ageHours <= 24) {
      score += 28;
      reasons.push('today(<24h)');
    } else if (ageHours <= 72) {
      score += 18;
      reasons.push('recent_3d');
    } else if (ageHours <= 168) {
      score += 10;
      reasons.push('this_week');
    } else {
      score += Math.max(0, 6 - Math.floor(ageHours / (24 * 14)));
    }

    // 2. Direct 1-to-1 weight + established human conversation weight
    if (!chat.isGroup) {
      score += 22;
      reasons.push('direct_1on1');
    } else if (ownerFirstName.length >= 3 && combinedInbound.toLowerCase().includes(ownerFirstName)) {
      score += 14;
      reasons.push('mentioned_in_group');
    }

    if (hasOwnerReplied) {
      score += 12;
      reasons.push('active_two_way');
    }

    const isSavedHumanName = Boolean(chat.name && !/^\+?[\d\s\-()∙•·*]+$/.test(chat.name.trim()));
    if (isSavedHumanName) {
      score += 8;
    }

    // 3. Open question / urgency / rupee signals
    if (QUESTION_SIGNAL_REGEX.test(combinedInbound)) {
      score += 18;
      reasons.push('open_question');
    }
    if (URGENCY_SIGNAL_REGEX.test(combinedInbound)) {
      score += 20;
      reasons.push('urgency');
    }
    if (RUPEE_DEAL_SIGNAL_REGEX.test(combinedInbound)) {
      score += 18;
      reasons.push('money_or_deal');
    }
    if (recentInboundCount >= 2) {
      score += Math.min(12, recentInboundCount * 4);
      reasons.push(`${recentInboundCount}_unread_msgs`);
    }

    candidates.push({
      chatId: chat.id,
      chatName: chat.name,
      phone: chat.phone || '',
      isGroup: Boolean(chat.isGroup),
      score,
      reasons,
      lastTimestamp: chat.lastTimestamp,
      lastTimestampIst: formatIstTimestamp(chat.lastTimestamp),
      lastMessage: redactSecrets(lastBody).slice(0, 220),
      recentInboundCount: Math.max(1, recentInboundCount),
      ...(chat.commitmentNote ? { commitmentNote: chat.commitmentNote } : {}),
    });
  }

  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      (Date.parse(b.lastTimestamp || '') || 0) - (Date.parse(a.lastTimestamp || '') || 0)
  );

  const top = candidates.slice(0, maxItems);
  return {
    totalNeedsYou: candidates.length,
    returned: top.length,
    items: top,
  };
}

function getIstCalendarDate(date: Date): { year: number; month: number; day: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).formatToParts(date);

  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const year = Number(get('year'));
  const month = Number(get('month')) - 1;
  const day = Number(get('day'));
  const wdStr = get('weekday');
  const weekday = WEEKDAY_SHORT.indexOf(wdStr as (typeof WEEKDAY_SHORT)[number]);
  return { year, month, day, weekday: weekday >= 0 ? weekday : 0 };
}

function matchWeekdayStyle(original: string, trueWeekdayIdx: number): string {
  const isLong = original.length > 3;
  const canonical = isLong ? WEEKDAY_LONG[trueWeekdayIdx] : WEEKDAY_SHORT[trueWeekdayIdx];
  if (original === original.toUpperCase()) return canonical.toUpperCase();
  if (original === original.toLowerCase()) return canonical.toLowerCase();
  return canonical;
}

function resolveYearForMonthDay(
  month: number,
  day: number,
  explicitYear: string | undefined,
  anchorDates: Array<{ year: number; month: number; day: number }>
): number {
  if (explicitYear) return Number(explicitYear);
  for (const a of anchorDates) {
    if (a.month === month && a.day === day) return a.year;
  }
  return anchorDates[1].year; // today's IST year
}

function computeWeekdayForYmd(year: number, month: number, day: number): number | null {
  if (day < 1 || day > 31 || month < 0 || month > 11) return null;
  const dt = new Date(Date.UTC(year, month, day, 12, 0, 0));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.getUTCDay();
}

const WEEKDAY_PATTERN =
  'Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?';
const MONTH_PATTERN =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';

const WD_DAY_MONTH_REGEX = new RegExp(
  `\\b(${WEEKDAY_PATTERN})(,?\\s+)(\\d{1,2})(st|nd|rd|th)?(\\s+)(${MONTH_PATTERN})(?:(,?\\s+)(\\d{4}))?\\b`,
  'gi'
);

const WD_MONTH_DAY_REGEX = new RegExp(
  `\\b(${WEEKDAY_PATTERN})(,?\\s+)(${MONTH_PATTERN})(\\s+)(\\d{1,2})(st|nd|rd|th)?(?:(,?\\s+)(\\d{4}))?\\b`,
  'gi'
);

const RELATIVE_DAY_WD_REGEX = new RegExp(
  `\\b(yesterday|today|tomorrow)(\\s*(?:\\(|,\\s*|—\\s*|-\\s*))(${WEEKDAY_PATTERN})\\b`,
  'gi'
);

/**
 * Post-processes every outgoing Qone reply:
 * 1. Redacts any leaked secrets/keys/passwords via `redactSecrets()`.
 * 2. Deterministically corrects hallucinated weekday mismatches for IST dates
 *    (e.g. if today IST is Mon 21 Dec, fixes "Tue 21 Dec" / "Sun 21 Dec" -> "Mon 21 Dec",
 *    and "Today (Tue)" -> "Today (Mon)").
 * 3. Strips ugly markdown `### ` headings and `---` horizontal lines.
 */
export function validateAndSanitizeReply(reply: string, now?: Date): string {
  if (!reply) return reply;

  let text = redactSecrets(reply);

  const refNow = now ?? new Date();
  const yesterdayIst = getIstCalendarDate(new Date(refNow.getTime() - 24 * 60 * 60 * 1000));
  const todayIst = getIstCalendarDate(refNow);
  const tomorrowIst = getIstCalendarDate(new Date(refNow.getTime() + 24 * 60 * 60 * 1000));
  const anchors = [yesterdayIst, todayIst, tomorrowIst];

  // Fix "Tue 21 Dec" / "Sunday, 21 December 2026"
  text = text.replace(
    WD_DAY_MONTH_REGEX,
    (
      full,
      wd: string,
      sep1: string,
      dayStr: string,
      ordinal: string | undefined,
      sep2: string,
      monthStr: string,
      sep3: string | undefined,
      yearStr: string | undefined
    ) => {
      const month = MONTH_INDEX[monthStr.toLowerCase()];
      const day = Number(dayStr);
      if (month === undefined) return full;
      const year = resolveYearForMonthDay(month, day, yearStr, anchors);
      const trueWd = computeWeekdayForYmd(year, month, day);
      if (trueWd === null) return full;
      const fixedWd = matchWeekdayStyle(wd, trueWd);
      return `${fixedWd}${sep1}${dayStr}${ordinal || ''}${sep2}${monthStr}${sep3 || ''}${yearStr || ''}`;
    }
  );

  // Fix "Tue Dec 21" / "Sunday, December 21, 2026"
  text = text.replace(
    WD_MONTH_DAY_REGEX,
    (
      full,
      wd: string,
      sep1: string,
      monthStr: string,
      sep2: string,
      dayStr: string,
      ordinal: string | undefined,
      sep3: string | undefined,
      yearStr: string | undefined
    ) => {
      const month = MONTH_INDEX[monthStr.toLowerCase()];
      const day = Number(dayStr);
      if (month === undefined) return full;
      const year = resolveYearForMonthDay(month, day, yearStr, anchors);
      const trueWd = computeWeekdayForYmd(year, month, day);
      if (trueWd === null) return full;
      const fixedWd = matchWeekdayStyle(wd, trueWd);
      return `${fixedWd}${sep1}${monthStr}${sep2}${dayStr}${ordinal || ''}${sep3 || ''}${yearStr || ''}`;
    }
  );

  // Fix "Today (Tue)" / "Tomorrow, Wed" / "Yesterday (Sat)"
  text = text.replace(
    RELATIVE_DAY_WD_REGEX,
    (_full, rel: string, sep: string, wd: string) => {
      const relLower = rel.toLowerCase();
      const target =
        relLower === 'yesterday'
          ? yesterdayIst
          : relLower === 'tomorrow'
            ? tomorrowIst
            : todayIst;
      const fixedWd = matchWeekdayStyle(wd, target.weekday);
      return `${rel}${sep}${fixedWd}`;
    }
  );

  // Strip ugly markdown headings (### Title -> *Title*) and horizontal rules (--- / ___ / ***)
  const cleanedLines = text
    .split('\n')
    .filter((line) => !/^\s*(?:-{3,}|_{3,}|\*{3,})\s*$/.test(line))
    .map((line) => {
      const headingMatch = line.match(/^\s*#{1,6}\s+(.*)$/);
      if (!headingMatch) return line;
      const inner = headingMatch[1].trim();
      if (!inner) return '';
      // If already wrapped in bold markers, normalize to WhatsApp *bold*
      const unwrapped = inner.replace(/^\*{1,2}(.+?)\*{1,2}$/, '$1').trim();
      return `*${unwrapped}*`;
    });

  return cleanedLines
    .join('\n')
    .replace(/\*\*([^*\n]+?)\*\*/g, '*$1*')
    // Strip broken custom-scheme markdown links like [Open RedBus](redbus://...) that fail in WhatsApp
    .replace(
      /\[([^\]\n]+)\]\(((?!https?:\/\/)[a-z][a-z0-9+.-]*:\/\/[^\s)]+)\)/gi,
      ''
    )
    // Strip stray bare custom mobile deep-link schemes from WhatsApp text (not clickable in WhatsApp)
    .replace(
      /\b(?:redbus|abhibus|swiggy|zomato|grofers|blinkit|zepto|uber|olacabs|rapido|makemytrip|intent):\/\/[^\s)]+/gi,
      ''
    )
    // Convert markdown links [Label](https://...) into WhatsApp-clickable bare URLs
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
      const cleanLabel = String(label || '').trim();
      if (!cleanLabel || cleanLabel === url || /^https?:\/\//i.test(cleanLabel)) return url;
      return `${cleanLabel}: ${url}`;
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
