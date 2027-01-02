import { ClawChat, ClawWorkspace } from './types';
import {
  isBusinessLeadAlertChat,
  isPromotionalChat,
  isTransactionalServiceChat,
} from './promo-filter';
import { redactSecrets } from './secret-guard';
import { buildOwnerWritingVoice } from './writing-voice';
import { validateAndSanitizeReply } from './wa-search';

export type RelationshipRiskType =
  | 'ghosting_them'
  | 'stalled_quote'
  | 'uncollected_payment'
  | 'response_drift'
  | 'healthy';

export interface RelationshipRadarContact {
  chatId: string;
  chatName: string;
  phone: string;
  isGroup: boolean;
  healthScore: number; // 0-100
  riskType: RelationshipRiskType;
  daysSilent: number;
  estimatedDealInr?: number;
  lastMessage: string;
  lastDirection: 'inbound' | 'outbound';
  suggestedFollowUp: string;
  reason: string;
}

export interface RelationshipRadarResult {
  totalAnalyzed: number;
  atRiskCount: number;
  totalAtRiskValueInr: number;
  items: RelationshipRadarContact[];
  summaryText: string;
}

const QUOTE_SIGNAL_REGEX =
  /\b(quote|quotation|proposal|pricing|price|estimate|estimation|invoice|rate\s*card|package|retainer|commercials|budget|deck|pitch|deliverables|offer\s+price|costing|setup\s+fee)\b/i;

const PAYMENT_DUE_SIGNAL_REGEX =
  /\b(payment|invoice|advance|pending|upi|due|balance\s+amount|balance\s+payment|transfer|neft|rtgs|imps|settle|settlement|remittance|pay\s+today|pay\s+tomorrow|payment\s+link|razorpay|qr\s+code|account\s+details|bank\s+details)\b/i;

const PAYMENT_CONFIRMED_REGEX =
  /\b(paid|payment\s+(?:done|sent|transferred|received|completed|cleared|made)|transferred|received\s+(?:the\s+)?(?:payment|amount|advance|funds)|credited|cleared|settled|utr\s*(?:no|id|#|:)?\s*[a-z0-9]{6,}|done\s+payment|sent\s+via\s+upi|gpay\s+done|phonepe\s+done)\b/i;

const FILLER_ONLY_REGEX =
  /^(?:ok(?:ay)?|kk?|k|yes|yeah|yep|yup|no|nope|sure|noted|done|fine|cool|great|nice|thanks?|thx|thank\s+you|ty|welcome|np|good\s*(?:morning|night|evening|afternoon)|gm|gn|hmm+|hm+|haan|ha|ji|thik\s*hai|theek\s*hai|alright|got\s+it|understood|sounds\s+good|will\s+do|👍+|👌+|🙏+|😂+|❤️+|✅+|🔥+|\.+|!+)$/i;

const NON_MONEY_K_CONTEXT_REGEX =
  /\b\d+(?:\.\d+)?\s*k\s*(?:video|resolution|uhd|display|screen|tv|monitor|camera|followers|subscribers|subs|views|likes|reach|impressions|steps|km|meters|run|marathon|words|lines|rows|users|leads)\b/i;

const DEAL_CONTEXT_REGEX =
  /₹|\brs\.?|\binr\b|\b(price|pricing|quote|quotation|proposal|invoice|payment|advance|budget|retainer|package|deal|fee|cost|charge|total|billing|amount|pending|due|setup|monthly|project|website|ads|plan|transfer|upi|lakhs?|crores?)\b/i;

function formatInrCompact(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded >= 10_000_000) {
    const cr = +(rounded / 10_000_000).toFixed(2);
    return `₹${cr}Cr`;
  }
  if (rounded >= 100_000) {
    const lakhs = +(rounded / 100_000).toFixed(2);
    return `₹${lakhs}L`;
  }
  return `₹${rounded.toLocaleString('en-IN')}`;
}

function parseIndianNumberString(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Extracts plausible Indian Rupee deal/money amounts from text:
 * handles ₹45,000, Rs. 1,25,000, INR 80000, 1.2L, 2.5 lakh, 35k, 1.5 cr.
 */
export function extractDealAmountInr(text: string): number | undefined {
  if (!text) return undefined;
  const clean = text.replace(/\s+/g, ' ');
  const candidates: number[] = [];

  // 1. Explicit lakh / crore with or without currency prefix: ₹1.2L, 1.5 lakh, 2 lakhs, 1.2 cr
  const lakhCroreRegex =
    /(?:₹|\brs\.?|\binr)?\s*(\d{1,3}(?:\.\d{1,2})?)\s*(lakh|lakhs|lac|lacs|l(?=\b|[^a-z])|cr|crore|crores)\b/gi;
  const volumeContextRegex =
    /\b(water|milk|petrol|diesel|fuel|oil|bottle|bottles|tank|litre|litres|liter|liters|ltr|engine|capacity)\b/i;
  let m: RegExpExecArray | null;
  while ((m = lakhCroreRegex.exec(clean)) !== null) {
    const val = parseIndianNumberString(m[1]);
    const unit = (m[2] || '').toLowerCase();
    // Avoid matching literal volume measurements ("2L water bottle") unless currency is explicit
    if (unit === 'l' && !/(?:₹|\brs\.?|\binr)/i.test(m[0]) && volumeContextRegex.test(clean)) {
      continue;
    }
    const mult = unit.startsWith('c') ? 10_000_000 : 100_000;
    const inr = Math.round(val * mult);
    if (inr >= 10_000 && inr <= 500_000_000) {
      candidates.push(inr);
    }
  }

  // 2. Explicit currency symbol + number (optionally with 'k'): ₹45,000, Rs. 35k, INR 1,20,000
  const explicitCurrencyRegex =
    /(?:₹|\brs\.?\s*|\binr\s*)(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d{1,2})?)\s*(k\b)?/gi;
  while ((m = explicitCurrencyRegex.exec(clean)) !== null) {
    const val = parseIndianNumberString(m[1]);
    const hasK = Boolean(m[2]);
    const inr = Math.round(hasK ? val * 1_000 : val);
    if (inr >= 500 && inr <= 500_000_000) {
      candidates.push(inr);
    }
  }

  // 3. Shorthand "35k" / "120k" / "15.5k" when not referring to 4k video or followers
  const shorthandKRegex = /\b(\d{1,3}(?:\.\d{1,2})?)\s*k\b/gi;
  const hasNonMoneyK = NON_MONEY_K_CONTEXT_REGEX.test(clean);
  const hasDealContext = DEAL_CONTEXT_REGEX.test(clean);
  while ((m = shorthandKRegex.exec(clean)) !== null) {
    const val = parseIndianNumberString(m[1]);
    const inr = Math.round(val * 1_000);
    // Avoid 2k/4k/8k display resolution unless deal context is explicit
    if ((val === 2 || val === 4 || val === 8) && !hasDealContext) continue;
    if (hasNonMoneyK && !hasDealContext) continue;
    if (inr >= 2_000 && inr <= 50_000_000) {
      candidates.push(inr);
    }
  }

  if (candidates.length === 0) return undefined;
  return Math.max(...candidates);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function getSortedMessages(chat: ClawChat): ClawChat['messages'] {
  return [...(chat.messages || [])].sort((a, b) => {
    const ta = Date.parse(a.timestamp || '') || 0;
    const tb = Date.parse(b.timestamp || '') || 0;
    return ta - tb;
  });
}

function extractFirstName(chatName: string): string {
  const clean = (chatName || '').trim();
  if (!clean || /^\+?[\d\s\-()∙•·*]+$/.test(clean)) return '';
  const first = clean.split(/\s+/)[0]?.replace(/[^a-zA-Z]/g, '') || '';
  return first.length >= 2 ? first : '';
}

function analyzeOwnerToneFlags(voiceGuide: string): {
  casualLowercase: boolean;
  prefersGreeting: boolean;
  ultraShort: boolean;
} {
  const lower = (voiceGuide || '').toLowerCase();
  return {
    casualLowercase: lower.includes('casual capitalization'),
    prefersGreeting: lower.includes('friendly greetings'),
    ultraShort: lower.includes('very crisp & concise'),
  };
}

function buildSuggestedFollowUp(params: {
  chatName: string;
  isGroup: boolean;
  riskType: RelationshipRiskType;
  daysSilent: number;
  estimatedDealInr?: number;
  lastMessage: string;
  tone: { casualLowercase: boolean; prefersGreeting: boolean; ultraShort: boolean };
}): string {
  const firstName = params.isGroup ? '' : extractFirstName(params.chatName);
  const hi = params.tone.prefersGreeting
    ? firstName
      ? `Hi ${firstName}, `
      : 'Hi, '
    : firstName
      ? `Hey ${firstName}, `
      : '';

  const amt = params.estimatedDealInr ? ` (${formatInrCompact(params.estimatedDealInr)})` : '';
  let draft = '';

  if (params.riskType === 'uncollected_payment') {
    draft = params.tone.ultraShort
      ? `${hi}quick check on the pending payment${amt} — let me know once processed.`
      : `${hi}just checking in on the pending payment${amt}. Let me know if you need the invoice or UPI details resent.`;
  } else if (params.riskType === 'stalled_quote') {
    draft = params.tone.ultraShort
      ? `${hi}checking in on the quote I shared — any questions before we kick off?`
      : `${hi}following up on the proposal${amt} I shared ${params.daysSilent}d ago. Happy to tweak the scope or hop on a quick 5-min call if needed.`;
  } else if (params.riskType === 'ghosting_them') {
    draft = params.tone.ultraShort
      ? `${hi}sorry for the delay — catching up on this now, will share an update shortly.`
      : `${hi}apologies for the late reply on this! Looking into it right now and will get back to you today.`;
  } else if (params.riskType === 'response_drift') {
    draft = `${hi}hope things are moving well on your end — let me know if anything is pending from my side this week.`;
  } else {
    draft = `${hi}just checking in — hope everything is going smoothly on your end.`;
  }

  if (params.tone.casualLowercase && draft.length > 2) {
    draft = draft[0].toLowerCase() + draft.slice(1);
  }
  return draft.trim();
}

function isSubstantiveInbound(body: string): boolean {
  const clean = (body || '').trim();
  if (!clean) return false;
  if (FILLER_ONLY_REGEX.test(clean)) return false;
  if (clean.includes('?')) return true;
  return clean.length >= 10;
}

export function buildRelationshipRadar(
  state: ClawWorkspace,
  opts?: { limit?: number; onlyAtRisk?: boolean }
): RelationshipRadarResult {
  const limit = Math.min(Math.max(1, opts?.limit ?? 15), 100);
  const onlyAtRisk = Boolean(opts?.onlyAtRisk);
  const ownerPhone = state.settings.ownerPhone || '';
  const nowMs = Date.now();
  const voiceGuide = buildOwnerWritingVoice(state);
  const tone = analyzeOwnerToneFlags(voiceGuide);

  const eligibleChats = (state.chats || []).filter((chat) => {
    if (!chat) return false;
    if (chat.permission === 'blocked' || chat.archived) return false;
    if (isPromotionalChat(chat, ownerPhone)) return false;
    if (isBusinessLeadAlertChat(chat.name, chat.phone, chat.lastMessage)) return false;
    if (isTransactionalServiceChat(chat)) return false;
    return true;
  });

  const analyzed: RelationshipRadarContact[] = [];

  for (const chat of eligibleChats) {
    const sorted = getSortedMessages(chat);
    const lastMsgObj = sorted[sorted.length - 1];
    const lastBodyRaw = (chat.lastMessage || lastMsgObj?.body || '').trim();
    const lastDirection: 'inbound' | 'outbound' =
      chat.lastDirection || lastMsgObj?.direction || 'inbound';
    const lastTsIso = chat.lastTimestamp || lastMsgObj?.timestamp || '';
    const lastTsMs = Date.parse(lastTsIso) || 0;
    if (!lastBodyRaw && sorted.length === 0) continue;

    const ageHours = lastTsMs > 0 ? Math.max(0, (nowMs - lastTsMs) / 3_600_000) : 0;
    const daysSilent = lastTsMs > 0 ? Math.floor(ageHours / 24) : 0;

    // Skip ancient dormant chats (> 90 days silent) unless they have an explicit deal amount & recent history
    if (daysSilent > 90 && !chat.commitmentNote) continue;

    const hasOwnerReplied = sorted.some((m) => m.direction === 'outbound');
    const hasInbound = sorted.some((m) => m.direction === 'inbound');
    const isTwoWay = hasOwnerReplied && hasInbound;

    // Scan last 40 messages for money / deal amounts
    const recentWindow = sorted.slice(-40);
    let estimatedDealInr: number | undefined;
    for (const m of recentWindow) {
      const amt = extractDealAmountInr(m.body || '');
      if (amt && (!estimatedDealInr || amt > estimatedDealInr)) {
        estimatedDealInr = amt;
      }
    }
    if (!estimatedDealInr && lastBodyRaw) {
      estimatedDealInr = extractDealAmountInr(lastBodyRaw);
    }

    // 1. Detect Uncollected Payment: recent mention of payment/invoice/advance/pending/UPI/due without subsequent confirmation
    let uncollectedPaymentHit: { daysAgo: number; snippet: string } | null = null;
    const paymentWindow = sorted.slice(-25);
    let lastPaymentAskIdx = -1;
    let lastPaymentConfirmIdx = -1;
    for (let i = 0; i < paymentWindow.length; i++) {
      const body = paymentWindow[i].body || '';
      if (PAYMENT_DUE_SIGNAL_REGEX.test(body)) {
        // Only treat as uncollected payment ask if it mentions payment/invoice/due and not solely a confirmation
        if (!PAYMENT_CONFIRMED_REGEX.test(body) || /\b(pending|due|balance|remaining|next\s+installment)\b/i.test(body)) {
          lastPaymentAskIdx = i;
        }
      }
      if (PAYMENT_CONFIRMED_REGEX.test(body) && !/\b(pending|still\s+due|not\s+received|haven'?t\s+received|yet\s+to\s+receive)\b/i.test(body)) {
        lastPaymentConfirmIdx = i;
      }
    }
    if (lastPaymentAskIdx >= 0 && lastPaymentAskIdx > lastPaymentConfirmIdx) {
      const askMsg = paymentWindow[lastPaymentAskIdx];
      const askTs = Date.parse(askMsg.timestamp || '') || lastTsMs;
      const askDays = askTs > 0 ? Math.floor(Math.max(0, nowMs - askTs) / 86_400_000) : daysSilent;
      if (askDays <= 45 && (estimatedDealInr || /\b(invoice|payment|advance|pending|due|upi|balance)\b/i.test(askMsg.body || ''))) {
        uncollectedPaymentHit = {
          daysAgo: askDays,
          snippet: redactSecrets(askMsg.body || '').replace(/\s+/g, ' ').slice(0, 100),
        };
      }
    }

    // 2. Detect Stalled Quote: outbound message mentioning quote/proposal/pricing/invoice with no reply for 2-30 days
    let stalledQuoteHit = false;
    if (lastDirection === 'outbound' && daysSilent >= 2 && daysSilent <= 30) {
      // Check last 3 consecutive outbound messages at the end of the thread
      const tailOutbound: string[] = [];
      for (let i = sorted.length - 1; i >= 0 && tailOutbound.length < 4; i--) {
        if (sorted[i].direction === 'outbound') {
          tailOutbound.push(sorted[i].body || '');
        } else {
          break;
        }
      }
      const tailText = [lastBodyRaw, ...tailOutbound].join(' ');
      if (QUOTE_SIGNAL_REGEX.test(tailText)) {
        stalledQuoteHit = true;
      }
    }

    // 3. Detect Ghosting Them: inbound message from established two-way human contact waiting unanswered for 1-21 days
    let ghostingHit = false;
    if (
      !chat.isGroup &&
      lastDirection === 'inbound' &&
      !chat.taskDone &&
      daysSilent >= 1 &&
      daysSilent <= 21 &&
      isTwoWay &&
      isSubstantiveInbound(lastBodyRaw)
    ) {
      ghostingHit = true;
    }

    // 4. Detect Response Drift: compare owner's recent reply gap vs earlier median reply gap
    let responseDriftHit: { recentMedianMin: number; earlierMedianMin: number; ratio: number } | null = null;
    if (!chat.isGroup && daysSilent <= 45 && sorted.length >= 10) {
      const replyGapsMin: number[] = [];
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (prev.direction === 'inbound' && curr.direction === 'outbound') {
          const tPrev = Date.parse(prev.timestamp || '') || 0;
          const tCurr = Date.parse(curr.timestamp || '') || 0;
          if (tPrev > 0 && tCurr > tPrev) {
            const gapMin = (tCurr - tPrev) / 60_000;
            // Ignore multi-week new topic starts (> 7 days)
            if (gapMin >= 1 && gapMin <= 7 * 24 * 60) {
              replyGapsMin.push(gapMin);
            }
          }
        }
      }

      if (replyGapsMin.length >= 6) {
        const recentGaps = replyGapsMin.slice(-3);
        const earlierGaps = replyGapsMin.slice(0, -3);
        const recentMed = median(recentGaps);
        const earlierMed = Math.max(5, median(earlierGaps));
        const ratio = recentMed / earlierMed;
        if (ratio >= 2.2 && recentMed >= 90) {
          responseDriftHit = {
            recentMedianMin: Math.round(recentMed),
            earlierMedianMin: Math.round(earlierMed),
            ratio: +ratio.toFixed(1),
          };
        }
      }
    }

    // Assign highest-priority riskType, healthScore (0-100), and crisp reason
    let riskType: RelationshipRiskType = 'healthy';
    let healthScore = 88;
    let reason = 'Active two-way conversation with healthy response rhythm.';

    if (uncollectedPaymentHit) {
      riskType = 'uncollected_payment';
      const penalty = Math.min(45, uncollectedPaymentHit.daysAgo * 3 + (estimatedDealInr ? 12 : 6));
      healthScore = Math.max(12, Math.min(52, 60 - penalty));
      reason = `Payment/invoice mentioned ${uncollectedPaymentHit.daysAgo}d ago${estimatedDealInr ? ` (${formatInrCompact(estimatedDealInr)})` : ''} with no confirmation yet.`;
    } else if (stalledQuoteHit) {
      riskType = 'stalled_quote';
      healthScore = Math.max(15, Math.min(55, Math.round(62 - daysSilent * 2.2)));
      reason = `You sent quote/pricing${estimatedDealInr ? ` (${formatInrCompact(estimatedDealInr)})` : ''} ${daysSilent}d ago with no reply yet.`;
    } else if (ghostingHit) {
      riskType = 'ghosting_them';
      healthScore = Math.max(18, Math.min(60, Math.round(70 - daysSilent * 3.2)));
      reason = `Unanswered message from ${chat.name} sitting for ${daysSilent}d.`;
    } else if (responseDriftHit) {
      riskType = 'response_drift';
      healthScore = Math.max(38, Math.min(72, Math.round(78 - Math.min(35, (responseDriftHit.ratio - 1) * 10))));
      const fmtGap = (m: number) => (m >= 60 ? `${(m / 60).toFixed(1)}h` : `${m}m`);
      reason = `Your reply gap slowed ${responseDriftHit.ratio}x (from ${fmtGap(responseDriftHit.earlierMedianMin)} to ${fmtGap(responseDriftHit.recentMedianMin)}).`;
    } else {
      // Healthy score modulated by recency and two-way activity
      const recencyPenalty = Math.min(18, Math.floor(daysSilent / 4));
      const twoWayBonus = isTwoWay ? 8 : 0;
      healthScore = Math.max(68, Math.min(98, 86 + twoWayBonus - recencyPenalty));
      reason =
        daysSilent === 0
          ? 'Active conversation today.'
          : `Healthy relationship (last touchpoint ${daysSilent}d ago).`;
    }

    const sanitizedLastMsg = redactSecrets(lastBodyRaw).replace(/\s+/g, ' ').slice(0, 180);
    const suggestedFollowUp = buildSuggestedFollowUp({
      chatName: chat.name,
      isGroup: Boolean(chat.isGroup),
      riskType,
      daysSilent,
      estimatedDealInr,
      lastMessage: sanitizedLastMsg,
      tone,
    });

    analyzed.push({
      chatId: chat.id,
      chatName: chat.name || chat.phone || chat.id,
      phone: chat.phone || '',
      isGroup: Boolean(chat.isGroup),
      healthScore,
      riskType,
      daysSilent,
      ...(estimatedDealInr ? { estimatedDealInr } : {}),
      lastMessage: sanitizedLastMsg,
      lastDirection,
      suggestedFollowUp,
      reason,
    });
  }

  const RISK_PRIORITY: Record<RelationshipRiskType, number> = {
    uncollected_payment: 4,
    stalled_quote: 3,
    ghosting_them: 2,
    response_drift: 1,
    healthy: 0,
  };

  analyzed.sort((a, b) => {
    const aRisk = a.riskType !== 'healthy' ? 1 : 0;
    const bRisk = b.riskType !== 'healthy' ? 1 : 0;
    if (bRisk !== aRisk) return bRisk - aRisk;

    // Prioritize high-value at-risk deals and lowest health scores
    const aScore =
      RISK_PRIORITY[a.riskType] * 100 +
      (100 - a.healthScore) +
      Math.min(120, Math.log10((a.estimatedDealInr || 0) + 1) * 20);
    const bScore =
      RISK_PRIORITY[b.riskType] * 100 +
      (100 - b.healthScore) +
      Math.min(120, Math.log10((b.estimatedDealInr || 0) + 1) * 20);
    return bScore - aScore;
  });

  const atRiskAll = analyzed.filter((item) => item.riskType !== 'healthy');
  const totalAtRiskValueInr = atRiskAll.reduce((sum, item) => sum + (item.estimatedDealInr || 0), 0);

  const filtered = onlyAtRisk ? atRiskAll : analyzed;
  const items = filtered.slice(0, limit);

  // Format crisp Perisclaw summaryText
  const RISK_BADGE: Record<RelationshipRiskType, string> = {
    uncollected_payment: 'Uncollected Payment',
    stalled_quote: 'Stalled Quote',
    ghosting_them: 'Ghosting Them',
    response_drift: 'Response Drift',
    healthy: 'Healthy',
  };

  const lines: string[] = [];
  if (atRiskAll.length === 0) {
    lines.push(
      `*Relationship & Revenue Radar* — All clear across ${analyzed.length} active human chats.`,
      '',
      'No stalled quotes, ghosted contacts, or uncollected payments detected right now.'
    );
  } else {
    const valueTag =
      totalAtRiskValueInr > 0 ? ` · *${formatInrCompact(totalAtRiskValueInr)}* pipeline at risk` : '';
    lines.push(
      `*Relationship & Revenue Radar* — ${atRiskAll.length} contact${atRiskAll.length === 1 ? '' : 's'} need attention${valueTag}`,
      ''
    );

    const shown = (onlyAtRisk ? items : atRiskAll).slice(0, 8);
    shown.forEach((item, idx) => {
      const dealTag = item.estimatedDealInr ? ` · *${formatInrCompact(item.estimatedDealInr)}*` : '';
      const phoneTag = !item.isGroup && item.phone ? ` (+${item.phone})` : '';
      lines.push(
        `${idx + 1}. *${item.chatName}*${phoneTag} — *${RISK_BADGE[item.riskType]}*${dealTag} (Health ${item.healthScore}/100)`,
        `   ${item.reason}`,
        `   _Follow-up:_ "${item.suggestedFollowUp}"`
      );
    });

    lines.push(
      '',
      `_Reply e.g. "draft follow-up to ${shown[0]?.chatName || 'contact'}" to queue an approval-ready WhatsApp nudge._`
    );
  }

  return {
    totalAnalyzed: analyzed.length,
    atRiskCount: atRiskAll.length,
    totalAtRiskValueInr,
    items,
    summaryText: validateAndSanitizeReply(lines.join('\n')),
  };
}
