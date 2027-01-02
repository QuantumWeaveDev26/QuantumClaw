'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bus,
  Calendar,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Headphones,
  IndianRupee,
  Loader2,
  Mail,
  MessageSquare,
  Package,
  Radar,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Send,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Sparkles,
  TrainFront,
  UserCheck,
  Users,
  Utensils,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ClawChat,
  ClawWorkspace,
  CommuteBriefingRecord,
  LedgerEntry,
  PhoneActionTask,
} from '@/lib/types';

export interface ExecutiveIntelligenceHubProps {
  workspace: ClawWorkspace | null;
  onWorkspaceRefresh: (ws?: ClawWorkspace) => void;
  onQuickAskQone: (prompt: string) => void;
}

type HubTabId = 'radar' | 'commute' | 'negotiator' | 'ledger' | 'dossier' | 'superapps';

interface RadarContactItem {
  id: string;
  chatId: string;
  name: string;
  phone: string;
  healthScore: number;
  riskKey: 'ghosting_them' | 'stalled_quote' | 'uncollected_payment' | 'response_drift' | 'other';
  riskLabel: string;
  daysSilent: number;
  estimatedDealInr: number;
  reason: string;
  suggestedFollowUp?: string;
}

interface NegotiationOptionItem {
  id: string;
  styleKey: 'hold_firm' | 'value_swap' | 'urgency_close' | 'other';
  title: string;
  rationale: string;
  message: string;
}

interface DossierItemLine {
  title: string;
  meta?: string;
  detail?: string;
  url?: string;
}

interface NormalizedDossier {
  name: string;
  phone?: string;
  email?: string;
  role?: string;
  healthScore?: number;
  healthLabel?: string;
  healthSummary?: string;
  estimatedDealInr?: number;
  dmSummary: string;
  groupMentions: DossierItemLine[];
  openCommitments: DossierItemLine[];
  recentEmails: DossierItemLine[];
  driveFiles: DossierItemLine[];
  meetingNotes: DossierItemLine[];
  suggestedOpeningLine: string;
}

interface SuperAppOption {
  id: Extract<
    PhoneActionTask['app'],
    'abhibus' | 'redbus' | 'swiggy' | 'zomato' | 'blinkit' | 'amazon' | 'irctc' | 'uber'
  >;
  name: string;
  subtitle: string;
  placeholder: string;
  defaultQuery: string;
  mode: 'booking_check' | 'cart_prep' | 'ride';
  Icon: React.ComponentType<{ className?: string }>;
}

const FOCUS_PRESETS: Array<{ label: string; buttonLabel: string; durationMinutes: number }> = [
  { label: 'Deep Work', buttonLabel: 'Deep Work 1h', durationMinutes: 60 },
  { label: 'In Meeting', buttonLabel: 'In Meeting 2h', durationMinutes: 120 },
  { label: 'Driving', buttonLabel: 'Driving 30m', durationMinutes: 30 },
];

const HUB_TABS: Array<{
  id: HubTabId;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'radar', label: 'Deal Radar', Icon: Radar },
  { id: 'commute', label: 'Commute Audio', Icon: Headphones },
  { id: 'negotiator', label: 'Negotiator', Icon: Scale },
  { id: 'ledger', label: 'UPI Ledger', Icon: IndianRupee },
  { id: 'dossier', label: 'Person Dossier', Icon: UserCheck },
  { id: 'superapps', label: 'Super-Apps', Icon: Smartphone },
];

const LEDGER_CATEGORY_LABELS: Record<LedgerEntry['category'], string> = {
  client_payment: 'Client Payment',
  travel: 'Travel',
  food: 'Food',
  telecom: 'Telecom',
  software: 'Software',
  bills: 'Bills',
  other: 'Other',
};

const SUPER_APPS: SuperAppOption[] = [
  {
    id: 'abhibus',
    name: 'AbhiBus',
    subtitle: 'Check / Book Bus',
    placeholder: 'e.g. Bengaluru Majestic to Puttur non-AC sleeper on AbhiBus',
    defaultQuery: 'Check my latest AbhiBus ticket & boarding point',
    mode: 'booking_check',
    Icon: Bus,
  },
  {
    id: 'redbus',
    name: 'RedBus',
    subtitle: 'Check Bus Ticket',
    placeholder: 'e.g. RedBus ticket to Hyderabad tonight',
    defaultQuery: 'Latest RedBus bus ticket & boarding point',
    mode: 'booking_check',
    Icon: Bus,
  },
  {
    id: 'swiggy',
    name: 'Swiggy',
    subtitle: 'Order Food',
    placeholder: 'e.g. Chicken biryani from Paradise on Swiggy',
    defaultQuery: 'Order food on Swiggy',
    mode: 'cart_prep',
    Icon: Utensils,
  },
  {
    id: 'zomato',
    name: 'Zomato',
    subtitle: 'Order Food',
    placeholder: 'e.g. Masala dosa & filter coffee on Zomato',
    defaultQuery: 'Order food on Zomato',
    mode: 'cart_prep',
    Icon: Utensils,
  },
  {
    id: 'blinkit',
    name: 'Blinkit',
    subtitle: '10-Min Groceries',
    placeholder: 'e.g. Milk, eggs, and cold coffee on Blinkit',
    defaultQuery: 'Order 10-min groceries on Blinkit',
    mode: 'cart_prep',
    Icon: ShoppingBag,
  },
  {
    id: 'amazon',
    name: 'Amazon',
    subtitle: 'Track Orders',
    placeholder: 'e.g. Track my latest Amazon delivery',
    defaultQuery: 'Track my latest Amazon orders',
    mode: 'booking_check',
    Icon: Package,
  },
  {
    id: 'irctc',
    name: 'IRCTC',
    subtitle: 'Train PNR',
    placeholder: 'e.g. Check IRCTC PNR & train departure',
    defaultQuery: 'Check my IRCTC train ticket & PNR status',
    mode: 'booking_check',
    Icon: TrainFront,
  },
  {
    id: 'uber',
    name: 'Uber',
    subtitle: 'Book Ride',
    placeholder: 'e.g. Uber cab to Kempegowda Airport',
    defaultQuery: 'Book an Uber ride',
    mode: 'ride',
    Icon: Car,
  },
];

// ---------------------------------------------------------------------------
// FORMATTING & NORMALIZATION HELPERS
// ---------------------------------------------------------------------------

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(Math.abs(amount)) : 0;
  try {
    return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(safe)}`;
  } catch {
    return `₹${safe}`;
  }
}

function formatIstShortDate(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  try {
    return new Date(ms).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

function formatIstDateTime(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  try {
    return new Date(ms).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

function formatIstTimeOnly(iso?: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  try {
    return new Date(ms).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

function formatCountdown(endsAtIso: string, nowMs: number): string {
  if (!endsAtIso || nowMs === 0) return 'Active';
  const endMs = Date.parse(endsAtIso);
  if (Number.isNaN(endMs)) return 'Active';
  const diffMs = endMs - nowMs;
  if (diffMs <= 0) return 'Wrapping up';
  const mins = Math.max(1, Math.ceil(diffMs / 60_000));
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m left` : `${hrs}h left`;
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function normalizeRiskCategory(
  rawType?: string,
  rawLabel?: string
): { key: RadarContactItem['riskKey']; label: string } {
  const combined = `${rawType || ''} ${rawLabel || ''}`.toLowerCase();
  if (combined.includes('ghost')) {
    return { key: 'ghosting_them', label: 'Ghosting Them' };
  }
  if (combined.includes('stalled') || combined.includes('quote') || combined.includes('proposal')) {
    return { key: 'stalled_quote', label: 'Stalled Quote' };
  }
  if (combined.includes('payment') || combined.includes('uncollected') || combined.includes('invoice') || combined.includes('overdue')) {
    return { key: 'uncollected_payment', label: 'Uncollected Payment' };
  }
  if (combined.includes('drift') || combined.includes('slow') || combined.includes('cooling')) {
    return { key: 'response_drift', label: 'Response Drift' };
  }
  const fallback = String(rawLabel || rawType || 'At Risk')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
  return { key: 'other', label: fallback || 'At Risk' };
}

function normalizeRadarItems(rawData: Record<string, unknown>): {
  items: RadarContactItem[];
  atRiskCount: number;
  estimatedValueInr: number;
} {
  const nestedReport =
    rawData.report && typeof rawData.report === 'object'
      ? (rawData.report as Record<string, unknown>)
      : rawData.radar && typeof rawData.radar === 'object' && !Array.isArray(rawData.radar)
        ? (rawData.radar as Record<string, unknown>)
        : null;

  const sourceObj = nestedReport || rawData;
  const rawList =
    (Array.isArray(sourceObj.items) && sourceObj.items) ||
    (Array.isArray(sourceObj.contacts) && sourceObj.contacts) ||
    (Array.isArray(sourceObj.atRisk) && sourceObj.atRisk) ||
    (Array.isArray(sourceObj.alerts) && sourceObj.alerts) ||
    (Array.isArray(sourceObj.relationships) && sourceObj.relationships) ||
    (Array.isArray(rawData.radar) && rawData.radar) ||
    [];

  const items: RadarContactItem[] = rawList
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .filter((entry) => String(entry.riskType || '').toLowerCase() !== 'healthy')
    .map((entry, idx) => {
      const name = String(
        entry.chatName || entry.name || entry.contactName || entry.phone || 'Contact'
      ).trim();
      const phone = String(entry.phone || '').trim();
      const chatId = String(entry.chatId || entry.id || `${phone || name}-${idx}`).trim();
      const scoreRaw = Number(entry.healthScore ?? entry.score ?? 45);
      const healthScore = Number.isFinite(scoreRaw)
        ? Math.max(0, Math.min(100, Math.round(scoreRaw)))
        : 45;
      const risk = normalizeRiskCategory(
        typeof entry.riskType === 'string'
          ? entry.riskType
          : typeof entry.category === 'string'
            ? entry.category
            : undefined,
        typeof entry.riskLabel === 'string'
          ? entry.riskLabel
          : typeof entry.badge === 'string'
            ? entry.badge
            : undefined
      );
      const daysSilentRaw = Number(
        entry.daysSilent ?? entry.silentDays ?? entry.daysSinceLastReply ?? 0
      );
      const daysSilent = Number.isFinite(daysSilentRaw) ? Math.max(0, Math.round(daysSilentRaw)) : 0;
      const dealRaw = Number(
        entry.estimatedDealInr ??
          entry.dealValueInr ??
          entry.valueAtRiskInr ??
          entry.amountInr ??
          0
      );
      const estimatedDealInr = Number.isFinite(dealRaw) && dealRaw > 0 ? Math.round(dealRaw) : 0;
      const reason = String(
        entry.reason ||
          entry.summary ||
          entry.detail ||
          entry.explanation ||
          entry.lastMessage ||
          'Conversation needs a proactive follow-up.'
      ).trim();
      const suggestedFollowUp =
        typeof entry.suggestedFollowUp === 'string' && entry.suggestedFollowUp.trim()
          ? entry.suggestedFollowUp.trim()
          : typeof entry.recommendedAction === 'string' && entry.recommendedAction.trim()
            ? entry.recommendedAction.trim()
            : undefined;

      return {
        id: chatId || `radar-${idx}`,
        chatId,
        name,
        phone,
        healthScore,
        riskKey: risk.key,
        riskLabel: risk.label,
        daysSilent,
        estimatedDealInr,
        reason,
        suggestedFollowUp,
      };
    });

  const summaryObj =
    sourceObj.summary && typeof sourceObj.summary === 'object'
      ? (sourceObj.summary as Record<string, unknown>)
      : null;

  const computedTotalInr = items.reduce((sum, item) => sum + item.estimatedDealInr, 0);
  const rawTotalInr = Number(
    sourceObj.totalAtRiskValueInr ??
      sourceObj.estimatedValueAtRiskInr ??
      sourceObj.totalValueAtRiskInr ??
      sourceObj.totalDealValueInr ??
      summaryObj?.totalAtRiskValueInr ??
      summaryObj?.estimatedValueAtRiskInr ??
      summaryObj?.totalValueAtRiskInr ??
      computedTotalInr
  );
  const rawCount = Number(
    sourceObj.atRiskCount ?? summaryObj?.atRiskCount ?? items.length
  );

  return {
    items,
    atRiskCount: Number.isFinite(rawCount) ? Math.max(items.length, rawCount) : items.length,
    estimatedValueInr:
      Number.isFinite(rawTotalInr) && rawTotalInr >= 0 ? Math.round(rawTotalInr) : computedTotalInr,
  };
}

function normalizeNegotiationOptions(rawData: Record<string, unknown>): NegotiationOptionItem[] {
  const nested =
    rawData.negotiation && typeof rawData.negotiation === 'object'
      ? (rawData.negotiation as Record<string, unknown>)
      : rawData;

  const rawList =
    (Array.isArray(nested.options) && nested.options) ||
    (Array.isArray(nested.replies) && nested.replies) ||
    (Array.isArray(nested.tactics) && nested.tactics) ||
    (Array.isArray(nested.strategies) && nested.strategies) ||
    [];

  const defaultTitles = ['Hold Firm', 'Value-Swap Concession', 'Urgency Close'];
  const defaultKeys: NegotiationOptionItem['styleKey'][] = [
    'hold_firm',
    'value_swap',
    'urgency_close',
  ];

  return rawList
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .slice(0, 3)
    .map((entry, idx) => {
      const rawTitle = String(
        entry.title || entry.label || entry.tactic || entry.strategy || entry.name || ''
      ).trim();
      const lower = `${rawTitle} ${String(entry.style || entry.type || '')}`.toLowerCase();

      let styleKey: NegotiationOptionItem['styleKey'] = defaultKeys[idx] || 'other';
      let title = rawTitle || defaultTitles[idx] || `Option ${idx + 1}`;
      if (lower.includes('firm') || lower.includes('hold') || lower.includes('anchor')) {
        styleKey = 'hold_firm';
        if (!rawTitle) title = 'Hold Firm';
      } else if (lower.includes('swap') || lower.includes('concession') || lower.includes('value')) {
        styleKey = 'value_swap';
        if (!rawTitle) title = 'Value-Swap Concession';
      } else if (lower.includes('urgency') || lower.includes('close') || lower.includes('deadline')) {
        styleKey = 'urgency_close';
        if (!rawTitle) title = 'Urgency Close';
      }

      const rationale = String(
        entry.rationale ||
          entry.why ||
          entry.reasoning ||
          entry.psychology ||
          entry.explanation ||
          'Tailored to protect margin while keeping momentum.'
      ).trim();

      const message = String(
        entry.draftMessage ||
          entry.message ||
          entry.reply ||
          entry.draft ||
          entry.text ||
          entry.body ||
          ''
      ).trim();

      return {
        id: String(entry.id || `neg-${idx}`),
        styleKey,
        title,
        rationale,
        message,
      };
    })
    .filter((opt) => Boolean(opt.message));
}

function normalizeDossierLines(raw: unknown): DossierItemLine[] {
  if (!Array.isArray(raw)) return [];
  const out: DossierItemLine[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ title: item.trim() });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const title = String(
        obj.title ||
          obj.subject ||
          obj.name ||
          obj.groupName ||
          obj.chatName ||
          obj.task ||
          obj.summary ||
          obj.snippet ||
          ''
      ).trim();
      if (!title) continue;
      const rawBucket =
        obj.bucket === 'needs_you'
          ? 'You Owe'
          : obj.bucket === 'waiting'
            ? 'Waiting On'
            : typeof obj.bucket === 'string'
              ? obj.bucket
              : '';
      const countPart =
        typeof obj.count === 'number' && obj.count > 0
          ? `${obj.count} ${obj.count === 1 ? 'mention' : 'mentions'}`
          : '';
      const metaParts = [
        countPart,
        String(obj.dueLabel || '').trim(),
        String(obj.latestIst || obj.date || obj.timestamp || obj.modifiedTime || '').trim(),
        String(obj.from || obj.status || rawBucket || '').trim(),
      ].filter(Boolean);
      const meta = metaParts.join(' · ');
      const detail = String(
        obj.latestSnippet ||
          obj.snippet ||
          obj.summary ||
          obj.detail ||
          obj.body ||
          obj.notes ||
          ''
      ).trim();
      const url = String(obj.webViewLink || obj.url || obj.link || '').trim();
      out.push({
        title,
        ...(meta ? { meta } : {}),
        ...(detail && detail !== title ? { detail } : {}),
        ...(url ? { url } : {}),
      });
    }
  }
  return out;
}

function normalizePersonDossier(
  rawData: Record<string, unknown>,
  fallbackQuery: string
): NormalizedDossier {
  const d =
    rawData.dossier && typeof rawData.dossier === 'object'
      ? (rawData.dossier as Record<string, unknown>)
      : rawData.brief && typeof rawData.brief === 'object'
        ? (rawData.brief as Record<string, unknown>)
        : rawData;

  const healthObj =
    d.relationshipHealth && typeof d.relationshipHealth === 'object'
      ? (d.relationshipHealth as Record<string, unknown>)
      : null;

  const scoreCandidate = Number(
    typeof d.relationshipHealth === 'number'
      ? d.relationshipHealth
      : (healthObj?.score ?? healthObj?.healthScore ?? d.healthScore ?? NaN)
  );
  const healthScore = Number.isFinite(scoreCandidate)
    ? Math.max(0, Math.min(100, Math.round(scoreCandidate)))
    : undefined;

  const dealCandidate = Number(d.estimatedDealInr ?? NaN);
  const estimatedDealInr =
    Number.isFinite(dealCandidate) && dealCandidate > 0
      ? Math.round(dealCandidate)
      : undefined;

  const healthLabel = String(
    healthObj?.label ||
      healthObj?.status ||
      (typeof d.relationshipHealth === 'string' ? d.relationshipHealth : '') ||
      d.healthStatus ||
      (healthScore !== undefined
        ? healthScore >= 70
          ? 'Strong'
          : healthScore >= 45
            ? 'Needs Attention'
            : 'At Risk'
        : '')
  ).trim();

  const healthSummary = String(
    healthObj?.summary || healthObj?.reason || d.healthSummary || ''
  ).trim();

  const rawDm = d.dmSummary ?? d.whatsappSummary ?? d.directChatSummary ?? d.summary ?? '';
  const dmSummary = Array.isArray(rawDm)
    ? rawDm.map((line) => String(line).trim()).filter(Boolean).join('\n')
    : String(rawDm || '').trim();

  return {
    name: String(d.name || d.personName || d.contactName || fallbackQuery || 'Contact').trim(),
    phone: typeof d.phone === 'string' && d.phone.trim() ? d.phone.trim() : undefined,
    email: typeof d.email === 'string' && d.email.trim() ? d.email.trim() : undefined,
    role: typeof d.role === 'string' && d.role.trim() ? d.role.trim() : undefined,
    healthScore,
    healthLabel: healthLabel || undefined,
    healthSummary: healthSummary || undefined,
    estimatedDealInr,
    dmSummary,
    groupMentions: normalizeDossierLines(d.groupMentions ?? d.groups),
    openCommitments: normalizeDossierLines(d.openCommitments ?? d.commitments ?? d.matters),
    recentEmails: normalizeDossierLines(d.recentEmails ?? d.emails),
    driveFiles: normalizeDossierLines(d.driveFiles ?? d.files),
    meetingNotes: normalizeDossierLines(d.meetingNotes ?? d.meetings),
    suggestedOpeningLine: String(
      d.suggestedOpeningLine || d.openingLine || d.icebreaker || d.recommendedOpener || ''
    ).trim(),
  };
}

// ---------------------------------------------------------------------------
// MAIN COMPONENT
// ---------------------------------------------------------------------------

export function ExecutiveIntelligenceHub({
  workspace,
  onWorkspaceRefresh,
  onQuickAskQone,
}: ExecutiveIntelligenceHubProps) {
  const [activeTab, setActiveTab] = useState<HubTabId>('radar');
  const [nowMs, setNowMs] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Focus Shield state
  const [focusBusyLabel, setFocusBusyLabel] = useState<string | null>(null);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [showHeldMessages, setShowHeldMessages] = useState<boolean>(false);
  const [catchUpSummary, setCatchUpSummary] = useState<string | null>(null);

  // Tab 1: Deal & Relationship Radar state
  const [radarLoading, setRadarLoading] = useState<boolean>(false);
  const [radarLoadedOnce, setRadarLoadedOnce] = useState<boolean>(false);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarItems, setRadarItems] = useState<RadarContactItem[]>([]);
  const [radarAtRiskCount, setRadarAtRiskCount] = useState<number>(0);
  const [radarValueAtRiskInr, setRadarValueAtRiskInr] = useState<number>(0);
  const radarAutoFetchedRef = useRef<boolean>(false);

  // Tab 2: Commute Mode Audio Briefing state
  const [commuteBusyMode, setCommuteBusyMode] = useState<'local' | 'whatsapp' | null>(null);
  const [commuteError, setCommuteError] = useState<string | null>(null);
  const [commuteNotice, setCommuteNotice] = useState<string | null>(null);
  const [localCommuteBrief, setLocalCommuteBrief] = useState<CommuteBriefingRecord | null>(null);

  // Tab 3: Shadow Negotiator Copilot state
  const [negSelectedTarget, setNegSelectedTarget] = useState<string>('');
  const [negCustomTarget, setNegCustomTarget] = useState<string>('');
  const [negObjection, setNegObjection] = useState<string>('');
  const [negLoading, setNegLoading] = useState<boolean>(false);
  const [negError, setNegError] = useState<string | null>(null);
  const [negTargetLabel, setNegTargetLabel] = useState<string>('');
  const [negContextSummary, setNegContextSummary] = useState<string>('');
  const [negOptions, setNegOptions] = useState<NegotiationOptionItem[]>([]);

  // Tab 4: UPI & Expense Ledger state
  const [ledgerScanning, setLedgerScanning] = useState<boolean>(false);
  const [ledgerExporting, setLedgerExporting] = useState<boolean>(false);
  const [ledgerCategory, setLedgerCategory] = useState<'all' | LedgerEntry['category']>('all');
  const [ledgerNotice, setLedgerNotice] = useState<{
    text: string;
    tone: 'success' | 'error';
    sheetUrl?: string;
  } | null>(null);
  const [localLedgerEntries, setLocalLedgerEntries] = useState<LedgerEntry[] | null>(null);
  const [scanUpcomingRenewals, setScanUpcomingRenewals] = useState<LedgerEntry[]>([]);

  // Tab 5: 1-Tap Pre-Call Person Dossier state
  const [dossierQuery, setDossierQuery] = useState<string>('');
  const [dossierLoading, setDossierLoading] = useState<boolean>(false);
  const [dossierError, setDossierError] = useState<string | null>(null);
  const [dossierResult, setDossierResult] = useState<NormalizedDossier | null>(null);

  // Tab 6: Indian Super-Apps & Phone Actions state
  const [selectedSuperAppId, setSelectedSuperAppId] = useState<SuperAppOption['id']>('abhibus');
  const [superAppQuery, setSuperAppQuery] = useState<string>('');
  const [dispatchingPhoneTask, setDispatchingPhoneTask] = useState<boolean>(false);
  const [runningAutopilotJob, setRunningAutopilotJob] = useState<boolean>(false);
  const [superAppNotice, setSuperAppNotice] = useState<{
    text: string;
    tone: 'success' | 'error';
  } | null>(null);

  // Client clock for Focus Shield countdown and 7-day renewals without SSR hydration mismatch
  useEffect(() => {
    setNowMs(Date.now());
    const interval = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const handleCopyText = useCallback((key: string, text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1800);
      })
      .catch(() => {});
  }, []);

  // Human non-promo chats for Negotiator dropdown & Dossier quick chips
  const humanChats = useMemo<ClawChat[]>(() => {
    const raw = workspace?.chats || [];
    return raw
      .filter((c) => !c.archived && !c.isPromotional && c.permission !== 'blocked')
      .sort((a, b) => {
        if (a.isGroup !== b.isGroup) return a.isGroup ? 1 : -1;
        return (Date.parse(b.lastTimestamp || '') || 0) - (Date.parse(a.lastTimestamp || '') || 0);
      });
  }, [workspace?.chats]);

  // Default Negotiator contact selection when human chats arrive
  useEffect(() => {
    if (!negSelectedTarget && humanChats.length > 0) {
      const first = humanChats[0];
      setNegSelectedTarget(first.phone || first.name);
    }
  }, [humanChats, negSelectedTarget]);

  // -------------------------------------------------------------------------
  // FOCUS SHIELD HANDLERS
  // -------------------------------------------------------------------------

  const focusShield = workspace?.focusShield;
  const isFocusActive = Boolean(focusShield?.active);

  const handleEnableFocusShield = async (durationMinutes: number, label: string) => {
    setFocusBusyLabel(label);
    setFocusError(null);
    setCatchUpSummary(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'enable_focus_shield',
          durationMinutes,
          label,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setFocusError(data.error || 'Could not activate Focus Shield.');
        return;
      }
      onWorkspaceRefresh(data.workspace);
    } catch {
      setFocusError('Network error activating Focus Shield.');
    } finally {
      setFocusBusyLabel(null);
    }
  };

  const handleDisableFocusShield = async () => {
    setFocusBusyLabel('disable');
    setFocusError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disable_focus_shield' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        summary?: string;
        catchUp?: string;
        catchUpSummary?: string;
        digest?: string;
        brief?: string;
        heldCount?: number;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setFocusError(data.error || 'Could not disable Focus Shield.');
        return;
      }
      const summaryText = String(
        data.catchUpSummary || data.catchUp || data.summary || data.digest || data.brief || ''
      ).trim();
      setCatchUpSummary(
        summaryText ||
          `Focus Shield ended. ${
            typeof data.heldCount === 'number'
              ? `${data.heldCount} held ${data.heldCount === 1 ? 'message' : 'messages'} released.`
              : 'All held messages are now ready in your inbox.'
          }`
      );
      setShowHeldMessages(false);
      onWorkspaceRefresh(data.workspace);
    } catch {
      setFocusError('Network error ending Focus Shield.');
    } finally {
      setFocusBusyLabel(null);
    }
  };

  // -------------------------------------------------------------------------
  // TAB 1: DEAL & RELATIONSHIP RADAR
  // -------------------------------------------------------------------------

  const fetchRelationshipRadar = useCallback(async () => {
    setRadarLoading(true);
    setRadarError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get_relationship_radar' }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        setRadarError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not scan Deal & Relationship Radar.'
        );
        return;
      }
      const normalized = normalizeRadarItems(data);
      setRadarItems(normalized.items);
      setRadarAtRiskCount(normalized.atRiskCount);
      setRadarValueAtRiskInr(normalized.estimatedValueInr);
      setRadarLoadedOnce(true);
    } catch {
      setRadarError('Network error loading Deal & Relationship Radar.');
    } finally {
      setRadarLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'radar' && !radarAutoFetchedRef.current) {
      radarAutoFetchedRef.current = true;
      void fetchRelationshipRadar();
    }
  }, [activeTab, fetchRelationshipRadar]);

  // -------------------------------------------------------------------------
  // TAB 2: COMMUTE MODE AUDIO BRIEFING
  // -------------------------------------------------------------------------

  const latestCommuteBriefing = localCommuteBrief || workspace?.latestCommuteBriefing || null;

  const handleGenerateCommuteBrief = async (sendToWhatsApp: boolean) => {
    setCommuteBusyMode(sendToWhatsApp ? 'whatsapp' : 'local');
    setCommuteError(null);
    setCommuteNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_commute_briefing',
          sendToWhatsApp,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        setCommuteError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not generate commute audio briefing.'
        );
        return;
      }

      const ws = data.workspace as ClawWorkspace | undefined;
      const rawBrief =
        (data.briefing as CommuteBriefingRecord | undefined) ||
        (data.commuteBriefing as CommuteBriefingRecord | undefined) ||
        (data.record as CommuteBriefingRecord | undefined) ||
        ws?.latestCommuteBriefing ||
        (typeof data.script === 'string'
          ? {
              id: `commute-${Date.now()}`,
              createdAt: new Date().toISOString(),
              script: data.script,
              audioUrl: typeof data.audioUrl === 'string' ? data.audioUrl : undefined,
              durationHintSec: Number(data.durationHintSec) || 60,
              deliveredToWhatsApp: Boolean(data.deliveredToWhatsApp || sendToWhatsApp),
            }
          : null);

      if (rawBrief) {
        setLocalCommuteBrief(rawBrief);
      }

      if (typeof data.error === 'string' && data.error.trim()) {
        setCommuteError(data.error.trim());
      } else {
        setCommuteNotice(
          sendToWhatsApp && rawBrief?.deliveredToWhatsApp
            ? '60-second voice briefing generated and dispatched to your WhatsApp.'
            : sendToWhatsApp
              ? '60-second briefing generated. Ready to play below.'
              : 'Fresh 60-second audio briefing is ready to play below.'
        );
      }
      onWorkspaceRefresh(ws);
    } catch {
      setCommuteError('Network error generating commute briefing.');
    } finally {
      setCommuteBusyMode(null);
    }
  };

  // -------------------------------------------------------------------------
  // TAB 3: SHADOW NEGOTIATOR COPILOT
  // -------------------------------------------------------------------------

  const handleGenerateNegotiation = async (e: React.FormEvent) => {
    e.preventDefault();
    const isCustom = negSelectedTarget === '__custom__' || humanChats.length === 0;
    const rawTarget = (isCustom ? negCustomTarget : negSelectedTarget).trim();
    if (!rawTarget) {
      setNegError('Select a contact or enter a name/phone first.');
      return;
    }

    const matchedChat = humanChats.find(
      (c) => c.phone === rawTarget || c.name === rawTarget || c.id === rawTarget
    );
    const displayTarget = matchedChat ? matchedChat.name : rawTarget;

    setNegLoading(true);
    setNegError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_negotiation_options',
          targetNameOrPhone: rawTarget,
          objectionContext: negObjection.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        setNegError(
          typeof data.error === 'string'
            ? data.error
            : 'Could not generate negotiation options.'
        );
        return;
      }

      const parsed = normalizeNegotiationOptions(data);
      if (parsed.length === 0) {
        setNegError('No tactical reply options were returned. Try adding more objection context.');
        return;
      }

      const nestedNeg =
        data.negotiation && typeof data.negotiation === 'object'
          ? (data.negotiation as Record<string, unknown>)
          : data;
      setNegTargetLabel(
        String(nestedNeg.targetName || data.targetName || data.contactName || displayTarget).trim()
      );
      setNegContextSummary(
        String(nestedNeg.threadContextSummary || data.threadContextSummary || '').trim()
      );
      setNegOptions(parsed);
    } catch {
      setNegError('Network error while generating negotiation options.');
    } finally {
      setNegLoading(false);
    }
  };

  // -------------------------------------------------------------------------
  // TAB 4: WHATSAPP UPI & EXPENSE LEDGER
  // -------------------------------------------------------------------------

  const ledgerEntries = useMemo<LedgerEntry[]>(() => {
    const list = workspace?.ledgerEntries ?? localLedgerEntries ?? [];
    return [...list].sort(
      (a, b) => (Date.parse(b.dateIso || '') || 0) - (Date.parse(a.dateIso || '') || 0)
    );
  }, [workspace?.ledgerEntries, localLedgerEntries]);

  const ledgerStats = useMemo(() => {
    let spend = 0;
    let income = 0;
    const categoryTotals: Record<string, { count: number; totalInr: number }> = {};

    for (const entry of ledgerEntries) {
      const amt = Number.isFinite(entry.amountInr) ? Math.max(0, entry.amountInr) : 0;
      if (entry.direction === 'income') {
        income += amt;
      } else {
        spend += amt;
      }
      const cat = entry.category || 'other';
      if (!categoryTotals[cat]) {
        categoryTotals[cat] = { count: 0, totalInr: 0 };
      }
      categoryTotals[cat].count += 1;
      categoryTotals[cat].totalInr += amt;
    }

    const computedRenewals =
      nowMs > 0
        ? ledgerEntries
            .filter((entry) => {
              if (!entry.recurringRenewalIso) return false;
              const ms = Date.parse(entry.recurringRenewalIso);
              if (Number.isNaN(ms)) return false;
              const diff = ms - nowMs;
              return diff >= -24 * 60 * 60 * 1000 && diff <= 7 * 24 * 60 * 60 * 1000;
            })
            .sort(
              (a, b) =>
                (Date.parse(a.recurringRenewalIso || '') || 0) -
                (Date.parse(b.recurringRenewalIso || '') || 0)
            )
        : [];

    const renewalMap = new Map<string, LedgerEntry>();
    for (const r of [...computedRenewals, ...scanUpcomingRenewals]) {
      if (r && r.id) renewalMap.set(r.id, r);
    }
    const upcomingRenewals = Array.from(renewalMap.values()).sort(
      (a, b) =>
        (Date.parse(a.recurringRenewalIso || '') || 0) -
        (Date.parse(b.recurringRenewalIso || '') || 0)
    );

    return {
      spend,
      income,
      net: income - spend,
      categoryTotals,
      upcomingRenewals,
    };
  }, [ledgerEntries, nowMs, scanUpcomingRenewals]);

  const filteredLedgerEntries = useMemo(() => {
    if (ledgerCategory === 'all') return ledgerEntries;
    return ledgerEntries.filter((e) => e.category === ledgerCategory);
  }, [ledgerEntries, ledgerCategory]);

  const handleScanExpenseLedger = async () => {
    setLedgerScanning(true);
    setLedgerNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan_expense_ledger', includeGmail: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        added?: number;
        addedCount?: number;
        entries?: LedgerEntry[];
        upcomingRenewals?: LedgerEntry[];
        result?: {
          addedCount?: number;
          entries?: LedgerEntry[];
          upcomingRenewals?: LedgerEntry[];
        };
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setLedgerNotice({
          text: data.error || 'Could not scan WhatsApp & Gmail receipts.',
          tone: 'error',
        });
        return;
      }
      const nextEntries =
        data.entries || data.result?.entries || data.workspace?.ledgerEntries;
      if (Array.isArray(nextEntries)) {
        setLocalLedgerEntries(nextEntries);
      }
      const nextRenewals = data.upcomingRenewals || data.result?.upcomingRenewals;
      if (Array.isArray(nextRenewals)) {
        setScanUpcomingRenewals(nextRenewals);
      }
      const addedCount = Number(data.addedCount ?? data.result?.addedCount ?? data.added ?? 0);
      setLedgerNotice({
        text:
          addedCount > 0
            ? `Scanned receipts: ${addedCount} new ${addedCount === 1 ? 'entry' : 'entries'} added.`
            : 'Receipt scan complete — ledger is up to date.',
        tone: 'success',
      });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setLedgerNotice({
        text: 'Network error scanning receipts.',
        tone: 'error',
      });
    } finally {
      setLedgerScanning(false);
    }
  };

  const handleSyncLedgerToSheet = async () => {
    setLedgerExporting(true);
    setLedgerNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_ledger_to_sheet' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sheetUrl?: string;
        spreadsheetUrl?: string;
        url?: string;
        rowsAppended?: number;
        exportedCount?: number;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setLedgerNotice({
          text: data.error || 'Could not export ledger to Google Sheets.',
          tone: 'error',
        });
        return;
      }
      const sheetUrl = data.sheetUrl || data.spreadsheetUrl || data.url;
      const syncedRows = data.rowsAppended ?? data.exportedCount;
      setLedgerNotice({
        text:
          typeof syncedRows === 'number'
            ? syncedRows > 0
              ? `Synced ${syncedRows} new ledger ${syncedRows === 1 ? 'row' : 'rows'} to Google Sheets.`
              : 'Google Sheet is already up to date with all ledger entries.'
            : 'Ledger synced to Google Sheets.',
        tone: 'success',
        ...(sheetUrl ? { sheetUrl } : {}),
      });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setLedgerNotice({
        text: 'Network error exporting ledger to Google Sheets.',
        tone: 'error',
      });
    } finally {
      setLedgerExporting(false);
    }
  };

  // -------------------------------------------------------------------------
  // TAB 5: 1-TAP PRE-CALL PERSON DOSSIER
  // -------------------------------------------------------------------------

  const runBuildDossier = async (queryInput: string) => {
    const q = queryInput.trim();
    if (!q) {
      setDossierError('Enter a person name, phone number, or tap a recent contact.');
      return;
    }
    setDossierQuery(q);
    setDossierLoading(true);
    setDossierError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'build_person_dossier', query: q }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        setDossierError(
          typeof data.error === 'string' ? data.error : 'Could not build person dossier.'
        );
        return;
      }
      setDossierResult(normalizePersonDossier(data, q));
    } catch {
      setDossierError('Network error building person dossier.');
    } finally {
      setDossierLoading(false);
    }
  };

  const handleDossierSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runBuildDossier(dossierQuery);
  };

  // -------------------------------------------------------------------------
  // TAB 6: INDIAN SUPER-APPS & PHONE ACTIONS
  // -------------------------------------------------------------------------

  const selectedSuperApp =
    SUPER_APPS.find((a) => a.id === selectedSuperAppId) || SUPER_APPS[0];

  const handleSuperAppViaQone = () => {
    const q = superAppQuery.trim() || selectedSuperApp.defaultQuery;
    if (selectedSuperApp.mode === 'booking_check') {
      onQuickAskQone(
        `Check my latest ${selectedSuperApp.name} details for "${q}" across Gmail and WhatsApp (extract PNR, timing, status, and boarding/delivery info). Do not place any orders or payments.`
      );
    } else if (selectedSuperApp.mode === 'cart_prep') {
      onQuickAskQone(
        `Use Cloud Browser to search ${selectedSuperApp.name} for "${q}" and prepare the cart/options — ALWAYS stop before payment and show me the exact total for my confirmation.`
      );
    } else {
      onQuickAskQone(
        `Help me prepare my ${selectedSuperApp.name} request for "${q}" (check calendar/messages for the destination address and queue a phone deep-link — never confirm payment automatically).`
      );
    }
  };

  const handleLaunchOnPhone = async () => {
    const queryText = superAppQuery.trim() || selectedSuperApp.defaultQuery;
    const title = `${selectedSuperApp.name}: ${queryText.slice(0, 48)}`;
    setDispatchingPhoneTask(true);
    setSuperAppNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'dispatch_phone_task',
          app: selectedSuperApp.id,
          title,
          query: queryText,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setSuperAppNotice({
          text: data.error || `Could not queue ${selectedSuperApp.name} phone action.`,
          tone: 'error',
        });
        return;
      }
      setSuperAppNotice({
        text: `Queued "${selectedSuperApp.name}" deep-link on your phone. Tap "Open in ${selectedSuperApp.name}" in the Phone Actions banner.`,
        tone: 'success',
      });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setSuperAppNotice({
        text: 'Network error dispatching phone action.',
        tone: 'error',
      });
    } finally {
      setDispatchingPhoneTask(false);
    }
  };

  const handleRunDirectPhoneAutopilot = async () => {
    const goalText = superAppQuery.trim() || selectedSuperApp.defaultQuery;
    setRunningAutopilotJob(true);
    setSuperAppNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_phone_automation_job',
          app: selectedSuperApp.id,
          goal: goalText,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setSuperAppNotice({
          text: data.error || `Could not queue Phone Autopilot for ${selectedSuperApp.name}.`,
          tone: 'error',
        });
        return;
      }
      setSuperAppNotice({
        text: `Phone Autopilot queued for ${selectedSuperApp.name}! Your Android Autopilot app will launch it, execute the goal, and hard-stop before any UPI/OTP/payment screen.`,
        tone: 'success',
      });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setSuperAppNotice({
        text: 'Network error starting Phone Autopilot.',
        tone: 'error',
      });
    } finally {
      setRunningAutopilotJob(false);
    }
  };

  // -------------------------------------------------------------------------
  // RENDER
  // -------------------------------------------------------------------------

  const heldMessages = focusShield?.heldMessages || [];
  const vipHeldCount = heldMessages.filter((m) => m.isVip).length;

  return (
    <div className="space-y-3.5 min-w-0 w-full max-w-4xl">
      {/* ===================================================================
          1. FOCUS SHIELD QUICK STRIP (ALWAYS VISIBLE AT TOP)
         =================================================================== */}
      {isFocusActive && focusShield ? (
        <section
          aria-label="Active Focus Shield"
          className="rounded-2xl border border-[#1F2937] bg-gradient-to-br from-[#111827] via-[#131D2B] to-[#0D2720] text-white p-3.5 sm:p-4 space-y-3 min-w-0 shadow-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-white">
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                    </span>
                    Focus Shield · {focusShield.label || 'Deep Work'}
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300">
                    {formatCountdown(focusShield.endsAt, nowMs)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-white/70 mt-1">
                  {focusShield.endsAt && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-emerald-400/80" />
                      Until {formatIstTimeOnly(focusShield.endsAt)} IST
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="w-3 h-3 text-emerald-400/80" />
                    {heldMessages.length} held{' '}
                    {heldMessages.length === 1 ? 'message' : 'messages'}
                    {vipHeldCount > 0 ? ` (${vipHeldCount} VIP)` : ''}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {heldMessages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHeldMessages((v) => !v)}
                  className="h-8 px-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] font-medium text-white/85 inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span>{showHeldMessages ? 'Hide held' : 'Preview held'}</span>
                  {showHeldMessages ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={focusBusyLabel !== null}
                onClick={() => void handleDisableFocusShield()}
                className="h-8 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#0B1117] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {focusBusyLabel === 'disable' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                <span>End Focus &amp; Get Catch-Up</span>
              </button>
            </div>
          </div>

          {showHeldMessages && heldMessages.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-white/[0.05] p-2.5 space-y-2 max-h-44 overflow-y-auto">
              {heldMessages.slice(0, 8).map((msg, idx) => (
                <div
                  key={`${msg.chatId}-${msg.timestamp}-${idx}`}
                  className="flex items-start justify-between gap-2 text-[11px] border-b border-white/10 last:border-b-0 pb-1.5 last:pb-0 min-w-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-white truncate">{msg.chatName}</span>
                      {msg.isVip && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 border border-amber-400/30">
                          VIP
                        </span>
                      )}
                    </div>
                    <p className="text-white/70 break-words line-clamp-2 mt-0.5">{msg.body}</p>
                  </div>
                  <span className="text-[10px] text-white/50 shrink-0">
                    {formatIstTimeOnly(msg.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {focusError && (
            <p className="text-[11px] text-red-200 bg-red-500/15 border border-red-400/30 rounded-lg px-2.5 py-1.5">
              {focusError}
            </p>
          )}
        </section>
      ) : (
        <section
          aria-label="Focus Shield quick presets"
          className="rounded-2xl border border-[#E5E7EB] bg-white p-3.5 sm:p-4 space-y-2.5 min-w-0"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#F4F4F6] border border-[#E5E7EB] text-[#111827] flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-[#111827] tracking-[-0.01em]">
                  Focus Shield
                </div>
                <p className="text-[11px] text-[#6B7280] truncate">
                  Hold non-VIP messages &amp; send calm auto-acknowledgements
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {FOCUS_PRESETS.map((preset) => {
                const isBusy = focusBusyLabel === preset.label;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={focusBusyLabel !== null}
                    onClick={() =>
                      void handleEnableFocusShield(preset.durationMinutes, preset.label)
                    }
                    className="h-8 px-2.5 rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] hover:bg-[#111827] hover:text-white hover:border-[#111827] text-[#111827] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    )}
                    <span>{preset.buttonLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {focusError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-xs text-red-700 flex items-center justify-between gap-2">
              <span className="min-w-0 break-words">{focusError}</span>
              <button
                type="button"
                onClick={() => setFocusError(null)}
                aria-label="Dismiss focus error"
                className="p-0.5 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </section>
      )}

      {/* Post-Focus Catch-Up Digest Banner */}
      {catchUpSummary && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:p-4 space-y-2 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Focus Shield Catch-Up</span>
            </div>
            <button
              type="button"
              onClick={() => setCatchUpSummary(null)}
              aria-label="Dismiss catch-up summary"
              className="p-0.5 text-emerald-700/70 hover:text-emerald-900 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-[#1F2937] leading-relaxed whitespace-pre-wrap break-words">
            {catchUpSummary}
          </p>
        </div>
      )}

      {/* ===================================================================
          2. MAIN EXECUTIVE INTELLIGENCE HUB CARD
         =================================================================== */}
      <section
        aria-label="Executive Intelligence Hub"
        className="rounded-2xl border border-[#E5E7EB] bg-white p-3.5 sm:p-5 space-y-4 min-w-0"
      >
        {/* Hub Title + 6-Feature Scrollable Pill Switcher */}
        <div className="space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold shrink-0">
                <Sparkles className="w-3 h-3" />
                Qone Intelligence
              </span>
              <h2 className="text-sm sm:text-base font-semibold text-[#111827] tracking-[-0.015em] truncate">
                Executive Command Hub
              </h2>
            </div>
          </div>

          {/* Horizontally Scrollable 6-Feature Pill Switcher */}
          <div className="w-full min-w-0 overflow-x-auto pb-1">
            <div
              role="tablist"
              aria-label="Executive intelligence tools"
              className="inline-flex items-center gap-1.5 min-w-full sm:min-w-0"
            >
              {HUB_TABS.map((tab) => {
                const isActive = activeTab === tab.id;
                const Icon = tab.Icon;
                const badgeCount =
                  tab.id === 'radar' && radarLoadedOnce && radarAtRiskCount > 0
                    ? radarAtRiskCount
                    : tab.id === 'ledger' && ledgerEntries.length > 0
                      ? ledgerEntries.length
                      : 0;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={`h-8 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#111827] text-white shadow-xs'
                        : 'bg-[#F4F4F6] text-[#4B5563] hover:text-[#111827] hover:bg-[#EBEDF0]'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive ? 'text-emerald-400' : 'text-[#6B7280]'
                      }`}
                    />
                    <span>{tab.label}</span>
                    {badgeCount > 0 && (
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full ${
                          isActive
                            ? tab.id === 'radar'
                              ? 'bg-amber-400/20 text-amber-300'
                              : 'bg-white/15 text-white'
                            : tab.id === 'radar'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-white text-[#4B5563]'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* =================================================================
            TAB 1: DEAL & RELATIONSHIP RADAR
           ================================================================= */}
        {activeTab === 'radar' && (
          <div className="space-y-3.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#111827]">
                  Deal &amp; Relationship Radar
                </h3>
                <p className="text-xs text-[#6B7280]">
                  Detects silent leads, stalled quotes, response drift, and uncollected payments.
                </p>
              </div>
              <button
                type="button"
                disabled={radarLoading}
                onClick={() => void fetchRelationshipRadar()}
                className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F8F9FA] text-xs font-medium text-[#111827] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${radarLoading ? 'animate-spin' : ''}`} />
                <span>{radarLoading ? 'Scanning…' : 'Refresh'}</span>
              </button>
            </div>

            {/* Summary KPI Strip */}
            <div className="grid grid-cols-2 gap-2.5 min-w-0">
              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 min-w-0">
                <div className="text-[11px] font-medium text-[#6B7280] truncate">
                  At-Risk Contacts
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span
                    className={`text-lg sm:text-xl font-semibold tabular-nums ${
                      radarAtRiskCount > 0 ? 'text-amber-700' : 'text-[#111827]'
                    }`}
                  >
                    {radarLoading && !radarLoadedOnce ? '—' : radarAtRiskCount}
                  </span>
                  {radarLoadedOnce && radarAtRiskCount === 0 && (
                    <span className="text-[10px] font-semibold text-emerald-700">Healthy</span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 min-w-0">
                <div className="text-[11px] font-medium text-[#6B7280] truncate">
                  Estimated Value at Risk
                </div>
                <div className="mt-1">
                  <span
                    className={`text-lg sm:text-xl font-semibold tabular-nums truncate block ${
                      radarValueAtRiskInr > 0 ? 'text-red-700' : 'text-[#111827]'
                    }`}
                  >
                    {radarLoading && !radarLoadedOnce ? '—' : formatInr(radarValueAtRiskInr)}
                  </span>
                </div>
              </div>
            </div>

            {radarError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center justify-between gap-2">
                <span className="min-w-0 break-words">{radarError}</span>
                <button
                  type="button"
                  onClick={() => void fetchRelationshipRadar()}
                  className="text-xs font-semibold underline shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {radarLoading && !radarLoadedOnce ? (
              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] py-8 px-4 flex flex-col items-center justify-center gap-2 text-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#6B7280]" />
                <p className="text-xs text-[#6B7280]">
                  Analyzing WhatsApp deal momentum &amp; response health…
                </p>
              </div>
            ) : radarItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] py-8 px-4 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-[#111827]">
                  No at-risk deals or ghosted relationships right now
                </p>
                <p className="text-[11px] text-[#6B7280] max-w-sm mx-auto">
                  Qone continuously monitors your synced human chats for unanswered quotes, overdue payments, and cooling conversations.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 min-w-0">
                {radarItems.map((contact) => {
                  const isHighRisk =
                    contact.riskKey === 'ghosting_them' ||
                    contact.riskKey === 'uncollected_payment' ||
                    contact.healthScore < 40;
                  const barColor =
                    contact.healthScore >= 70
                      ? 'bg-emerald-500'
                      : contact.healthScore >= 40
                        ? 'bg-amber-500'
                        : 'bg-red-500';

                  return (
                    <div
                      key={contact.id}
                      className="rounded-xl border border-[#E5E7EB] bg-white hover:border-[#D1D5DB] p-3.5 space-y-2.5 transition-colors min-w-0"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-[#F4F4F6] border border-[#E5E7EB] text-[#111827] text-[11px] font-semibold flex items-center justify-center shrink-0">
                            {getInitials(contact.name)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-semibold text-[#111827] truncate">
                              {contact.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6B7280]">
                              <span>
                                {contact.daysSilent === 0
                                  ? 'Active today'
                                  : `${contact.daysSilent}d silent`}
                              </span>
                              {contact.estimatedDealInr > 0 && (
                                <span className="font-semibold text-[#111827] tabular-nums">
                                  · {formatInr(contact.estimatedDealInr)} est.
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                            isHighRisk
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {contact.riskLabel}
                        </span>
                      </div>

                      {/* Health Score Bar (0-100) */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-medium text-[#6B7280]">
                          <span>Relationship Health</span>
                          <span className="font-semibold text-[#111827] tabular-nums">
                            {contact.healthScore}/100
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${barColor}`}
                            style={{ width: `${contact.healthScore}%` }}
                          />
                        </div>
                      </div>

                      <p className="text-xs text-[#4B5563] leading-relaxed break-words">
                        {contact.reason}
                      </p>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            onQuickAskQone(
                              `Draft a crisp, natural WhatsApp follow-up to ${contact.name}${
                                contact.phone ? ` (${contact.phone})` : ''
                              } regarding ${contact.riskLabel} (${contact.daysSilent} days silent). Context: ${
                                contact.reason
                              }${
                                contact.suggestedFollowUp
                                  ? `. Suggested angle: ${contact.suggestedFollowUp}`
                                  : ''
                              }. Stage the draft for my approval before sending.`
                            )
                          }
                          className="h-8 px-3 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Draft Follow-Up</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            TAB 2: COMMUTE MODE AUDIO BRIEFING
           ================================================================= */}
        {activeTab === 'commute' && (
          <div className="space-y-3.5 min-w-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#111827]">
                Commute Mode Audio Briefing
              </h3>
              <p className="text-xs text-[#6B7280]">
                Listen to a hands-free 60-second executive voice digest of urgent messages, deadlines, and meetings.
              </p>
            </div>

            {/* Primary Action Buttons */}
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={commuteBusyMode !== null}
                onClick={() => void handleGenerateCommuteBrief(false)}
                className="h-9 px-3.5 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {commuteBusyMode === 'local' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>
                  {commuteBusyMode === 'local'
                    ? 'Generating Audio…'
                    : 'Generate 60s Audio Brief'}
                </span>
              </button>

              <button
                type="button"
                disabled={commuteBusyMode !== null}
                onClick={() => void handleGenerateCommuteBrief(true)}
                className="h-9 px-3.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100/70 text-emerald-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {commuteBusyMode === 'whatsapp' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                ) : (
                  <Send className="w-3.5 h-3.5 text-emerald-700" />
                )}
                <span>
                  {commuteBusyMode === 'whatsapp'
                    ? 'Sending to WhatsApp…'
                    : 'Send Voice Brief to My WhatsApp'}
                </span>
              </button>
            </div>

            {commuteError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {commuteError}
              </div>
            )}

            {commuteNotice && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center justify-between gap-2">
                <span className="min-w-0 break-words">{commuteNotice}</span>
                <button
                  type="button"
                  onClick={() => setCommuteNotice(null)}
                  aria-label="Dismiss briefing notice"
                  className="p-0.5 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {latestCommuteBriefing ? (
              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 sm:p-4 space-y-3 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#111827]">
                      <Headphones className="w-3.5 h-3.5 text-emerald-600" />
                      Latest Brief
                    </span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-white border border-[#E5E7EB] text-[#4B5563]">
                      ~{latestCommuteBriefing.durationHintSec || 60}s
                    </span>
                    {latestCommuteBriefing.deliveredToWhatsApp && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700">
                        Sent to WhatsApp
                      </span>
                    )}
                  </div>
                  {latestCommuteBriefing.createdAt && (
                    <span className="text-[10px] text-[#6B7280]">
                      {formatIstDateTime(latestCommuteBriefing.createdAt)} IST
                    </span>
                  )}
                </div>

                {latestCommuteBriefing.audioUrl ? (
                  <div className="rounded-xl bg-white border border-[#E5E7EB] p-2">
                    <audio
                      controls
                      preload="metadata"
                      src={latestCommuteBriefing.audioUrl}
                      className="w-full h-10"
                    />
                  </div>
                ) : (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                    Audio track was unavailable (script generated below). Configure TTS credentials in Settings to stream voice playback.
                  </div>
                )}

                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#4B5563]">
                      Spoken Script Preview
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText('commute-script', latestCommuteBriefing.script)
                      }
                      className="text-[11px] font-medium text-[#6B7280] hover:text-[#111827] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'commute-script' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy script</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 text-xs text-[#374151] leading-relaxed whitespace-pre-wrap break-words max-h-56 overflow-y-auto">
                    {latestCommuteBriefing.script}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] py-8 px-4 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-white border border-[#E5E7EB] text-[#111827] flex items-center justify-center mx-auto">
                  <Headphones className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-[#111827]">
                  No commute briefing generated yet
                </p>
                <p className="text-[11px] text-[#6B7280] max-w-sm mx-auto">
                  Tap &ldquo;Generate 60s Audio Brief&rdquo; to turn your pending WhatsApp messages, deadlines, and calendar into a crisp voice brief.
                </p>
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            TAB 3: SHADOW NEGOTIATOR COPILOT
           ================================================================= */}
        {activeTab === 'negotiator' && (
          <div className="space-y-3.5 min-w-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#111827]">
                Shadow Negotiator Copilot
              </h3>
              <p className="text-xs text-[#6B7280]">
                Generates 3 tactical replies calibrated to your chat history — Hold Firm, Value-Swap, and Urgency Close.
              </p>
            </div>

            <form onSubmit={handleGenerateNegotiation} className="space-y-2.5 min-w-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                <div className="space-y-1 min-w-0">
                  <label
                    htmlFor="qone-neg-contact"
                    className="block text-[11px] font-medium text-[#4B5563]"
                  >
                    Counterparty Contact
                  </label>
                  {humanChats.length > 0 ? (
                    <select
                      id="qone-neg-contact"
                      value={negSelectedTarget}
                      onChange={(e) => setNegSelectedTarget(e.target.value)}
                      className="w-full h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] focus:bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#111827]"
                    >
                      {humanChats.slice(0, 60).map((chat) => (
                        <option key={chat.id} value={chat.phone || chat.name}>
                          {chat.name}
                          {chat.isGroup ? ' (Group)' : ''}
                        </option>
                      ))}
                      <option value="__custom__">Other (type name or phone)…</option>
                    </select>
                  ) : (
                    <input
                      id="qone-neg-contact"
                      type="text"
                      value={negCustomTarget}
                      onChange={(e) => setNegCustomTarget(e.target.value)}
                      placeholder="Contact name or phone number"
                      className="w-full h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] focus:bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                    />
                  )}
                </div>

                {humanChats.length > 0 && negSelectedTarget === '__custom__' && (
                  <div className="space-y-1 min-w-0">
                    <label
                      htmlFor="qone-neg-custom"
                      className="block text-[11px] font-medium text-[#4B5563]"
                    >
                      Name or Phone
                    </label>
                    <input
                      id="qone-neg-custom"
                      type="text"
                      value={negCustomTarget}
                      onChange={(e) => setNegCustomTarget(e.target.value)}
                      placeholder="e.g. Vikram Mehta or +9198..."
                      className="w-full h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] focus:bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                    />
                  </div>
                )}

                <div
                  className={`space-y-1 min-w-0 ${
                    humanChats.length > 0 && negSelectedTarget === '__custom__'
                      ? 'sm:col-span-2'
                      : ''
                  }`}
                >
                  <label
                    htmlFor="qone-neg-objection"
                    className="block text-[11px] font-medium text-[#4B5563]"
                  >
                    Objection / Context (Optional)
                  </label>
                  <input
                    id="qone-neg-objection"
                    type="text"
                    value={negObjection}
                    onChange={(e) => setNegObjection(e.target.value)}
                    placeholder="e.g. Client wants ₹30 instead of ₹35, or asking for 20% discount"
                    className="w-full h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] focus:bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={negLoading}
                className="w-full sm:w-auto h-9 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {negLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                ) : (
                  <Scale className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>{negLoading ? 'Crafting 3 Plays…' : 'Generate 3 Tactical Replies'}</span>
              </button>
            </form>

            {negError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {negError}
              </div>
            )}

            {negOptions.length > 0 ? (
              <div className="space-y-2.5 min-w-0">
                {(negTargetLabel || negContextSummary) && (
                  <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] px-3 py-2 space-y-0.5 min-w-0">
                    {negTargetLabel && (
                      <div className="text-[11px] font-medium text-[#6B7280]">
                        Tactical replies prepared for{' '}
                        <span className="font-semibold text-[#111827]">{negTargetLabel}</span>
                      </div>
                    )}
                    {negContextSummary && (
                      <p className="text-[11px] text-[#6B7280] leading-relaxed break-words">
                        {negContextSummary}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 min-w-0">
                  {negOptions.map((opt) => {
                    const pillClass =
                      opt.styleKey === 'value_swap'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : opt.styleKey === 'urgency_close'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-[#111827] text-white border-[#111827]';

                    return (
                      <div
                        key={opt.id}
                        className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 space-y-2.5 min-w-0"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${pillClass}`}
                          >
                            {opt.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyText(`neg-${opt.id}`, opt.message)}
                            className="text-[11px] font-medium text-[#6B7280] hover:text-[#111827] inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === `neg-${opt.id}` ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>

                        <p className="text-[11px] text-[#6B7280] leading-relaxed break-words">
                          <span className="font-semibold text-[#374151]">Why it works:</span>{' '}
                          {opt.rationale}
                        </p>

                        <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#111827] leading-relaxed whitespace-pre-wrap break-words">
                          {opt.message}
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              onQuickAskQone(
                                `Stage this exact WhatsApp reply to ${
                                  negTargetLabel || 'the contact'
                                } (${opt.title} play) for my approval before sending:\n\n"${
                                  opt.message
                                }"`
                              )
                            }
                            className="h-8 px-3 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <Send className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Stage Draft for Approval</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] py-7 px-4 text-center space-y-1.5">
                <p className="text-xs font-semibold text-[#111827]">
                  Pick a contact and enter any price or timeline pushback
                </p>
                <p className="text-[11px] text-[#6B7280] max-w-sm mx-auto">
                  Qone reads recent messages in that thread to draft Hold Firm, Value-Swap Concession, and Urgency Close replies ready for 1-tap approval.
                </p>
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            TAB 4: WHATSAPP UPI & EXPENSE LEDGER
           ================================================================= */}
        {activeTab === 'ledger' && (
          <div className="space-y-3.5 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#111827]">
                  WhatsApp UPI &amp; Expense Ledger
                </h3>
                <p className="text-xs text-[#6B7280]">
                  Auto-extracts UPI slips, invoices, client payments, and renewals from WhatsApp &amp; Gmail.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={ledgerScanning}
                  onClick={() => void handleScanExpenseLedger()}
                  className="h-8 px-3 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {ledgerScanning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  ) : (
                    <Receipt className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>
                    {ledgerScanning ? 'Scanning…' : 'Scan WhatsApp & Gmail Receipts'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={ledgerExporting || ledgerEntries.length === 0}
                  onClick={() => void handleSyncLedgerToSheet()}
                  className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F8F9FA] text-[#111827] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {ledgerExporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  <span>{ledgerExporting ? 'Exporting…' : 'Export to Google Sheet'}</span>
                </button>
              </div>
            </div>

            {ledgerNotice && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium border flex flex-wrap items-center justify-between gap-2 ${
                  ledgerNotice.tone === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <span className="min-w-0 break-words">{ledgerNotice.text}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {ledgerNotice.sheetUrl && (
                    <a
                      href={ledgerNotice.sheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline font-semibold text-emerald-900"
                    >
                      <span>Open Sheet</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setLedgerNotice(null)}
                    aria-label="Dismiss ledger notice"
                    className="p-0.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Spend / Income / Net KPIs */}
            <div className="grid grid-cols-3 gap-2 min-w-0">
              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-2.5 sm:p-3 min-w-0">
                <div className="flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-[#6B7280]">
                  <ArrowUpRight className="w-3 h-3 text-[#6B7280] shrink-0" />
                  <span className="truncate">Spend</span>
                </div>
                <div className="mt-1 text-sm sm:text-base font-semibold text-[#111827] tabular-nums truncate">
                  {formatInr(ledgerStats.spend)}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-2.5 sm:p-3 min-w-0">
                <div className="flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-emerald-800">
                  <ArrowDownLeft className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span className="truncate">Income</span>
                </div>
                <div className="mt-1 text-sm sm:text-base font-semibold text-emerald-700 tabular-nums truncate">
                  {formatInr(ledgerStats.income)}
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-2.5 sm:p-3 min-w-0">
                <div className="text-[10px] sm:text-[11px] font-medium text-[#6B7280] truncate">
                  Net
                </div>
                <div
                  className={`mt-1 text-sm sm:text-base font-semibold tabular-nums truncate ${
                    ledgerStats.net > 0
                      ? 'text-emerald-700'
                      : ledgerStats.net < 0
                        ? 'text-amber-700'
                        : 'text-[#111827]'
                  }`}
                >
                  {ledgerStats.net >= 0 ? '+' : '-'}
                  {formatInr(ledgerStats.net)}
                </div>
              </div>
            </div>

            {/* Upcoming Renewals within 7 Days */}
            {ledgerStats.upcomingRenewals.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>
                    Upcoming Renewals (Next 7 Days · {ledgerStats.upcomingRenewals.length})
                  </span>
                </div>
                <div className="space-y-1.5">
                  {ledgerStats.upcomingRenewals.map((item) => (
                    <div
                      key={`ren-${item.id}`}
                      className="flex items-center justify-between gap-2 text-xs bg-white/80 border border-amber-200/70 rounded-lg px-2.5 py-1.5 min-w-0"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-semibold text-[#111827]">{item.vendor}</span>
                        <span className="text-[#6B7280]">
                          {' '}
                          · renews {formatIstShortDate(item.recurringRenewalIso)}
                        </span>
                      </div>
                      <span className="font-semibold text-amber-800 tabular-nums shrink-0">
                        {formatInr(item.amountInr)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Category Filter Chips */}
            {ledgerEntries.length > 0 && (
              <div className="w-full min-w-0 overflow-x-auto pb-0.5">
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLedgerCategory('all')}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-medium shrink-0 cursor-pointer transition-colors ${
                      ledgerCategory === 'all'
                        ? 'bg-[#111827] text-white'
                        : 'bg-[#F4F4F6] text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    All ({ledgerEntries.length})
                  </button>
                  {(Object.keys(LEDGER_CATEGORY_LABELS) as LedgerEntry['category'][]).map((cat) => {
                    const stat = ledgerStats.categoryTotals[cat];
                    if (!stat) return null;
                    const active = ledgerCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setLedgerCategory(cat)}
                        className={`h-7 px-2.5 rounded-full text-[11px] font-medium shrink-0 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#111827] text-white'
                            : 'bg-[#F4F4F6] text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        {LEDGER_CATEGORY_LABELS[cat]} · {formatInr(stat.totalInr)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Itemized Ledger Rows */}
            {filteredLedgerEntries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] py-8 px-4 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-white border border-[#E5E7EB] text-[#111827] flex items-center justify-center mx-auto">
                  <Receipt className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-[#111827]">
                  {ledgerEntries.length === 0
                    ? 'No UPI receipts or invoices tracked yet'
                    : 'No entries in this category'}
                </p>
                <p className="text-[11px] text-[#6B7280] max-w-sm mx-auto">
                  Tap &ldquo;Scan WhatsApp &amp; Gmail Receipts&rdquo; to extract UPI payments, bills, and client transfers automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#F3F4F6] rounded-xl border border-[#E5E7EB] bg-white overflow-hidden">
                {filteredLedgerEntries.map((entry) => {
                  const isIncome = entry.direction === 'income';
                  return (
                    <div
                      key={entry.id}
                      className="p-3 flex items-start justify-between gap-3 hover:bg-[#FAFAFA] transition-colors min-w-0"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-[#111827] truncate">
                            {entry.vendor}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-[#F4F4F6] text-[#4B5563] shrink-0">
                            {LEDGER_CATEGORY_LABELS[entry.category] || entry.category}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md border border-[#E5E7EB] bg-white text-[#6B7280] capitalize shrink-0">
                            {entry.source}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#6B7280] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{formatIstShortDate(entry.dateIso)}</span>
                          {entry.sourceChatName && (
                            <span className="truncate">· {entry.sourceChatName}</span>
                          )}
                          {entry.refId && (
                            <span className="font-mono text-[10px] text-[#9CA3AF]">
                              #{entry.refId}
                            </span>
                          )}
                        </div>
                        {entry.notes && (
                          <p className="text-[11px] text-[#4B5563] break-words">{entry.notes}</p>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-xs sm:text-sm font-semibold tabular-nums ${
                            isIncome ? 'text-emerald-700' : 'text-[#111827]'
                          }`}
                        >
                          {isIncome ? '+' : '-'}
                          {formatInr(entry.amountInr)}
                        </div>
                        {entry.recurringRenewalIso && (
                          <div className="text-[10px] text-amber-700 font-medium mt-0.5">
                            Renews {formatIstShortDate(entry.recurringRenewalIso)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            TAB 5: 1-TAP PRE-CALL PERSON DOSSIER
           ================================================================= */}
        {activeTab === 'dossier' && (
          <div className="space-y-3.5 min-w-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#111827]">
                1-Tap Pre-Call Person Dossier
              </h3>
              <p className="text-xs text-[#6B7280]">
                Instantly unifies WhatsApp DMs, group mentions, open commitments, Gmail, Drive files, and meeting notes.
              </p>
            </div>

            <form
              onSubmit={handleDossierSubmit}
              className="flex flex-col sm:flex-row gap-2 min-w-0"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={dossierQuery}
                  onChange={(e) => setDossierQuery(e.target.value)}
                  placeholder="Enter contact name, company, or phone…"
                  className="w-full h-10 sm:h-9 pl-9 pr-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] focus:bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                />
              </div>
              <button
                type="submit"
                disabled={dossierLoading || !dossierQuery.trim()}
                className="h-10 sm:h-9 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0 transition-colors"
              >
                {dossierLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>{dossierLoading ? 'Building…' : 'Build Dossier'}</span>
              </button>
            </form>

            {/* Quick Chips from Recent Human Chats */}
            {humanChats.filter((c) => !c.isGroup).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-[#6B7280] mr-0.5">Quick prep:</span>
                {humanChats
                  .filter((c) => !c.isGroup)
                  .slice(0, 6)
                  .map((chat) => (
                    <button
                      key={chat.id}
                      type="button"
                      disabled={dossierLoading}
                      onClick={() => void runBuildDossier(chat.name)}
                      className="h-7 px-2.5 rounded-full border border-[#E5E7EB] bg-[#FAFAFA] hover:bg-[#111827] hover:text-white hover:border-[#111827] text-[11px] font-medium text-[#374151] cursor-pointer disabled:opacity-50 transition-colors truncate max-w-[160px]"
                    >
                      {chat.name}
                    </button>
                  ))}
              </div>
            )}

            {dossierError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {dossierError}
              </div>
            )}

            {dossierLoading ? (
              <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] py-8 px-4 flex flex-col items-center justify-center gap-2 text-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#6B7280]" />
                <p className="text-xs text-[#6B7280]">
                  Compiling cross-channel cheat-sheet for {dossierQuery}…
                </p>
              </div>
            ) : dossierResult ? (
              <div className="space-y-3 min-w-0">
                {/* Identity & Relationship Health Header */}
                <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 space-y-2 min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-[#111827] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                        {getInitials(dossierResult.name)}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-[#111827] truncate">
                          {dossierResult.name}
                        </h4>
                        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[#6B7280]">
                          {dossierResult.role && <span>{dossierResult.role}</span>}
                          {dossierResult.phone && <span>{dossierResult.phone}</span>}
                          {dossierResult.email && (
                            <span className="truncate">{dossierResult.email}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {dossierResult.estimatedDealInr !== undefined && (
                        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-[#E5E7EB] bg-white text-[#111827] tabular-nums">
                          {formatInr(dossierResult.estimatedDealInr)} est.
                        </span>
                      )}
                      {(dossierResult.healthScore !== undefined || dossierResult.healthLabel) && (
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${
                            dossierResult.healthScore !== undefined && dossierResult.healthScore < 45
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : dossierResult.healthScore !== undefined &&
                                  dossierResult.healthScore < 70
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {dossierResult.healthLabel || 'Health'}
                          {dossierResult.healthScore !== undefined
                            ? ` · ${dossierResult.healthScore}/100`
                            : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  {dossierResult.healthSummary && (
                    <p className="text-xs text-[#4B5563] leading-relaxed break-words">
                      {dossierResult.healthSummary}
                    </p>
                  )}
                </div>

                {/* Highlighted Suggested Opening Line */}
                {dossierResult.suggestedOpeningLine && (
                  <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 to-white p-3.5 space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                        Suggested Opening Line
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText('dossier-opener', dossierResult.suggestedOpeningLine)
                        }
                        className="text-[11px] font-medium text-emerald-800 hover:text-emerald-950 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'dossier-opener' ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-xs sm:text-sm font-medium text-[#111827] leading-relaxed break-words">
                      &ldquo;{dossierResult.suggestedOpeningLine}&rdquo;
                    </p>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          onQuickAskQone(
                            `Stage a WhatsApp check-in message to ${dossierResult.name} before our call using this opening line: "${dossierResult.suggestedOpeningLine}". Wait for my approval before sending.`
                          )
                        }
                        className="h-7 px-2.5 rounded-lg bg-[#111827] hover:bg-[#1F2937] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <MessageSquare className="w-3 h-3 text-emerald-400" />
                        <span>Draft Check-In</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Unified Cheat-Sheet Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                  {/* DM Summary */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-1.5 sm:col-span-2 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                      <MessageSquare className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>DM Summary</span>
                    </div>
                    <p className="text-xs text-[#4B5563] leading-relaxed whitespace-pre-wrap break-words">
                      {dossierResult.dmSummary || 'No direct WhatsApp chat summary found.'}
                    </p>
                  </div>

                  {/* Open Commitments */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-2 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                      <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Open Commitments ({dossierResult.openCommitments.length})</span>
                    </div>
                    {dossierResult.openCommitments.length === 0 ? (
                      <p className="text-[11px] text-[#9CA3AF]">No open commitments tracked.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {dossierResult.openCommitments.map((item, idx) => (
                          <li
                            key={`cmt-${idx}`}
                            className="text-xs text-[#374151] bg-[#FAFAFA] border border-[#E5E7EB] rounded-lg px-2.5 py-1.5 break-words"
                          >
                            <div className="font-medium text-[#111827]">{item.title}</div>
                            {item.meta && (
                              <div className="text-[10px] text-amber-700 mt-0.5">{item.meta}</div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Group Mentions */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-2 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                      <Users className="w-3.5 h-3.5 text-[#4B5563] shrink-0" />
                      <span>Group Mentions ({dossierResult.groupMentions.length})</span>
                    </div>
                    {dossierResult.groupMentions.length === 0 ? (
                      <p className="text-[11px] text-[#9CA3AF]">No recent group mentions found.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {dossierResult.groupMentions.map((item, idx) => (
                          <li
                            key={`grp-${idx}`}
                            className="text-xs text-[#374151] bg-[#FAFAFA] border border-[#E5E7EB] rounded-lg px-2.5 py-1.5 break-words"
                          >
                            <div className="font-medium text-[#111827]">{item.title}</div>
                            {item.detail && (
                              <div className="text-[11px] text-[#6B7280] mt-0.5">{item.detail}</div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Recent Emails */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-2 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                      <Mail className="w-3.5 h-3.5 text-[#4B5563] shrink-0" />
                      <span>Recent Emails ({dossierResult.recentEmails.length})</span>
                    </div>
                    {dossierResult.recentEmails.length === 0 ? (
                      <p className="text-[11px] text-[#9CA3AF]">No matching emails found.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {dossierResult.recentEmails.map((item, idx) => (
                          <li
                            key={`mail-${idx}`}
                            className="text-xs text-[#374151] bg-[#FAFAFA] border border-[#E5E7EB] rounded-lg px-2.5 py-1.5 break-words"
                          >
                            <div className="font-medium text-[#111827]">{item.title}</div>
                            {item.meta && (
                              <div className="text-[10px] text-[#6B7280] mt-0.5">{item.meta}</div>
                            )}
                            {item.detail && (
                              <div className="text-[11px] text-[#6B7280] mt-0.5 line-clamp-2">
                                {item.detail}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Drive Files */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-2 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                      <FolderOpen className="w-3.5 h-3.5 text-[#4B5563] shrink-0" />
                      <span>Drive Files ({dossierResult.driveFiles.length})</span>
                    </div>
                    {dossierResult.driveFiles.length === 0 ? (
                      <p className="text-[11px] text-[#9CA3AF]">No linked Drive files found.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {dossierResult.driveFiles.map((item, idx) => (
                          <li
                            key={`drv-${idx}`}
                            className="text-xs bg-[#FAFAFA] border border-[#E5E7EB] rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-[#111827] truncate">
                                {item.title}
                              </div>
                              {item.meta && (
                                <div className="text-[10px] text-[#6B7280]">{item.meta}</div>
                              )}
                            </div>
                            {item.url && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open ${item.title}`}
                                className="text-emerald-700 hover:text-emerald-900 shrink-0"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Meeting Notes */}
                  <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 space-y-2 sm:col-span-2 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
                      <Calendar className="w-3.5 h-3.5 text-[#4B5563] shrink-0" />
                      <span>Meeting Notes ({dossierResult.meetingNotes.length})</span>
                    </div>
                    {dossierResult.meetingNotes.length === 0 ? (
                      <p className="text-[11px] text-[#9CA3AF]">No past meeting notes logged.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {dossierResult.meetingNotes.map((item, idx) => (
                          <li
                            key={`mtg-${idx}`}
                            className="text-xs bg-[#FAFAFA] border border-[#E5E7EB] rounded-lg px-2.5 py-2 space-y-0.5 break-words"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-medium text-[#111827] inline-flex items-center gap-1">
                                <FileText className="w-3 h-3 text-[#6B7280] shrink-0" />
                                {item.title}
                              </span>
                              {item.meta && (
                                <span className="text-[10px] text-[#6B7280]">{item.meta}</span>
                              )}
                            </div>
                            {item.detail && (
                              <p className="text-[11px] text-[#4B5563] leading-relaxed">
                                {item.detail}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] py-8 px-4 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-white border border-[#E5E7EB] text-[#111827] flex items-center justify-center mx-auto">
                  <UserCheck className="w-4 h-4" />
                </div>
                <p className="text-xs font-semibold text-[#111827]">
                  Walk into every call 100% briefed
                </p>
                <p className="text-[11px] text-[#6B7280] max-w-sm mx-auto">
                  Search any client, vendor, or teammate above to pull their full cross-channel history and a suggested opening line in one tap.
                </p>
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            TAB 6: INDIAN SUPER-APPS & PHONE ACTIONS
           ================================================================= */}
        {activeTab === 'superapps' && (
          <div className="space-y-3.5 min-w-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#111827]">
                Indian Super-Apps &amp; Phone Actions
              </h3>
              <p className="text-xs text-[#6B7280]">
                Check live bookings from Gmail/WhatsApp, prep carts safely before payment, or launch directly on your phone.
              </p>
            </div>

            {/* 7 Quick Super-App Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 min-w-0">
              {SUPER_APPS.map((app) => {
                const Icon = app.Icon;
                const isSelected = selectedSuperAppId === app.id;
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setSelectedSuperAppId(app.id);
                      setSuperAppNotice(null);
                    }}
                    className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer min-w-0 flex items-center gap-2.5 ${
                      isSelected
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E7EB] bg-[#FAFAFA] hover:bg-white hover:border-[#D1D5DB] text-[#111827]'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                          : 'bg-white text-[#111827] border border-[#E5E7EB]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{app.name}</div>
                      <div
                        className={`text-[10px] truncate ${
                          isSelected ? 'text-white/70' : 'text-[#6B7280]'
                        }`}
                      >
                        {app.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Compact Query Input + Two Action Buttons */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 sm:p-3.5 space-y-2.5 min-w-0">
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="qone-superapp-query"
                  className="block text-[11px] font-medium text-[#4B5563]"
                >
                  What should Qone handle on {selectedSuperApp.name}?
                </label>
                <input
                  id="qone-superapp-query"
                  type="text"
                  value={superAppQuery}
                  onChange={(e) => setSuperAppQuery(e.target.value)}
                  placeholder={selectedSuperApp.placeholder}
                  className="w-full h-10 sm:h-9 px-3 rounded-xl border border-[#E5E7EB] bg-white text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={handleSuperAppViaQone}
                  className="flex-1 h-9 px-3.5 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Check / Prep via Qone AI</span>
                </button>

                <button
                  type="button"
                  disabled={runningAutopilotJob}
                  onClick={() => void handleRunDirectPhoneAutopilot()}
                  className="flex-1 h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {runningAutopilotJob ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-white shrink-0" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 text-white shrink-0" />
                  )}
                  <span>
                    {runningAutopilotJob ? 'Starting…' : 'Run Directly on Phone'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={dispatchingPhoneTask}
                  onClick={() => void handleLaunchOnPhone()}
                  className="h-9 px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100/70 text-emerald-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {dispatchingPhoneTask ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700 shrink-0" />
                  ) : (
                    <Smartphone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  )}
                  <span>
                    {dispatchingPhoneTask ? 'Queueing…' : 'Deep-Link'}
                  </span>
                </button>
              </div>

              <p className="text-[11px] text-[#6B7280] leading-relaxed">
                Safety guardrail: Qone extracts tickets/orders or prepares carts and always stops before any payment or checkout.
              </p>
            </div>

            {superAppNotice && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium border flex items-center justify-between gap-2 ${
                  superAppNotice.tone === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <span className="min-w-0 break-words">{superAppNotice.text}</span>
                <button
                  type="button"
                  onClick={() => setSuperAppNotice(null)}
                  aria-label="Dismiss super-app notice"
                  className="p-0.5 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

export default ExecutiveIntelligenceHub;
