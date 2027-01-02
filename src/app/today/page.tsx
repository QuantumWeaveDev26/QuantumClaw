'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  HelpCircle,
  Inbox,
  KeyRound,
  Layers,
  LayoutGrid,
  Link2,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Mic,
  Pause,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  ApprovalDraft,
  AssistantSkill,
  ChatPermission,
  ClawAutomation,
  ClawChat,
  ClawMission,
  ClawSettings,
  ClawWorkspace,
  ConnectedApp,
  GlobalSendPolicy,
  McpClientGrant,
  McpScope,
  TriageBucket,
  VaultLogin,
} from '@/lib/types';

import QoneFlowPanel from '@/components/QoneFlowPanel';
import CommitmentsAndSecurityPanel from '@/components/CommitmentsAndSecurityPanel';
import WatchRulesAndAutomationsPanel from '@/components/WatchRulesAndAutomationsPanel';
import InboxPowerBar from '@/components/InboxPowerBar';
import ExecutiveIntelligenceHub from '@/components/ExecutiveIntelligenceHub';
import PhoneTasksBanner from '@/components/PhoneTasksBanner';
import {
  MobileAppSettingsCard,
  MobileBottomNav,
  useQoneAndroidBridge,
} from '@/components/MobileAppAndNavShell';

type PrimaryTab = 'today' | 'inbox' | 'work' | 'apps' | 'mcp' | 'settings';
type SettingsSubTab = 'personalization' | 'vault' | 'permissions' | 'skills' | 'usage' | 'billing' | 'account';

interface SyncProgress {
  syncing: boolean;
  done: number;
  total: number;
  currentChat?: string;
  totalMessagesExtracted?: number;
}

interface BridgeStatus {
  ok?: boolean;
  running: boolean;
  waLoggedIn: boolean;
  waState?: string;
  phone?: string;
  syncProgress?: SyncProgress;
}

const COUNTRY_CODES = [
  { code: '+91', label: 'IN +91' },
  { code: '+1', label: 'US +1' },
  { code: '+44', label: 'UK +44' },
  { code: '+971', label: 'AE +971' },
  { code: '+65', label: 'SG +65' },
  { code: '+61', label: 'AU +61' },
];

const TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Dubai',
  'Asia/Singapore',
];

const ALL_DAYS: ClawAutomation['days'] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const DEFAULT_APPS: ConnectedApp[] = [
  {
    id: 'app-gmail',
    name: 'Gmail',
    category: 'Google',
    description: 'Read threads, draft replies, and cross-check email commitments.',
    connected: false,
  },
  {
    id: 'app-gcal',
    name: 'Google Calendar',
    category: 'Google',
    description: 'Check availability, schedule meetings, and prep daily agendas.',
    connected: false,
  },
  {
    id: 'app-gdrive',
    name: 'Google Drive',
    category: 'Google',
    description: 'Search proposals, SOPs, and shared folders on demand.',
    connected: false,
  },
  {
    id: 'app-gsheets',
    name: 'Google Sheets',
    category: 'Google',
    description: 'Log leads, update trackers, and query live spreadsheet metrics.',
    connected: false,
  },
  {
    id: 'app-gcontacts',
    name: 'Google Contacts',
    category: 'Google',
    description: 'Resolve phone numbers, roles, and company context automatically.',
    connected: false,
  },
  {
    id: 'app-notion',
    name: 'Notion',
    category: 'Productivity',
    description: 'Sync notes, project wikis, and structured task databases.',
    connected: false,
  },
  {
    id: 'app-hubspot',
    name: 'HubSpot',
    category: 'CRM & Payments',
    description: 'Look up deal stages, log WhatsApp touchpoints, and update contacts.',
    connected: false,
  },
  {
    id: 'app-stripe',
    name: 'Stripe',
    category: 'CRM & Payments',
    description: 'Verify invoice status, payment links, and subscription health.',
    connected: false,
  },
  {
    id: 'app-calendly',
    name: 'Calendly',
    category: 'Productivity',
    description: 'Share booking links and track upcoming client discovery calls.',
    connected: false,
  },
];

const DEFAULT_BUILTIN_SKILLS: AssistantSkill[] = [
  {
    id: 'skill-commitment-radar',
    name: 'Commitment Radar',
    type: 'builtin',
    description: 'Detects promises, deadlines, and unanswered asks across WhatsApp threads.',
    instructions:
      'Scan incoming and outgoing messages for explicit or implied commitments. Surface overdue promises in Needs you and track pending replies in Waiting.',
    enabled: true,
    updatedAt: '',
  },
  {
    id: 'skill-executive-drafts',
    name: 'Executive Reply Drafting',
    type: 'builtin',
    description: 'Drafts crisp, natural WhatsApp replies matching your personal tone.',
    instructions:
      'Keep drafts concise, warm, and direct. Never fabricate dates, prices, or commitments. Respect all Hard Rules before proposing a message.',
    enabled: true,
    updatedAt: '',
  },
  {
    id: 'skill-morning-briefing',
    name: 'Morning Briefing Compiler',
    type: 'builtin',
    description: 'Summarizes Needs you chats, active missions, and pending approvals at 9:30 AM.',
    instructions:
      'Group items by urgency: Needs you first, then active missions requiring input, then waiting follow-ups. Keep the full briefing scannable in 30 seconds.',
    enabled: true,
    updatedAt: '',
  },
];

function getInitials(name?: string): string {
  const parts = (name || 'NR').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatShortTime(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const now = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return timeStr;
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) {
    return `Yesterday, ${timeStr}`;
  }
  const dateStr = d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${dateStr}, ${timeStr}`;
}

function formatMessageDateTime(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const dateStr = d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${dateStr}, ${timeStr}`;
}

function formatDateLabel(ts?: string): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

function permissionLabel(p: ChatPermission): string {
  if (p === 'read_write') return 'Read & write';
  if (p === 'read_only') return 'Read only';
  return 'Blocked';
}

function triageLabel(t: TriageBucket): string {
  if (t === 'needs_you') return 'Needs you';
  if (t === 'waiting') return 'Waiting';
  return 'Later';
}

function renderAppIcon(app: ConnectedApp) {
  const id = app.id.toLowerCase();
  const name = app.name.toLowerCase();
  if (id.includes('gmail') || name.includes('gmail')) return <Mail className="w-4 h-4 text-[#111827]" />;
  if (id.includes('gcal') || name.includes('calendar') || name.includes('calendly'))
    return <Calendar className="w-4 h-4 text-[#111827]" />;
  if (id.includes('gdrive') || name.includes('drive'))
    return <HardDrive className="w-4 h-4 text-[#111827]" />;
  if (id.includes('gsheets') || name.includes('sheets'))
    return <FileSpreadsheet className="w-4 h-4 text-[#111827]" />;
  if (id.includes('gcontacts') || name.includes('contacts'))
    return <Users className="w-4 h-4 text-[#111827]" />;
  if (name.includes('notion')) return <FileText className="w-4 h-4 text-[#111827]" />;
  if (name.includes('stripe')) return <CreditCard className="w-4 h-4 text-[#111827]" />;
  if (name.includes('hubspot')) return <FolderOpen className="w-4 h-4 text-[#111827]" />;
  return <Plug className="w-4 h-4 text-[#111827]" />;
}

function senderNameColor(name: string): string {
  const palette = [
    'text-emerald-700',
    'text-sky-700',
    'text-violet-700',
    'text-amber-700',
    'text-rose-700',
    'text-teal-700',
    'text-indigo-700',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return palette[Math.abs(hash) % palette.length];
}

function renderChatAvatar(chat: ClawChat, sizeClass = 'w-9 h-9') {
  if (chat.avatarUrl) {
    return (
      <img
        src={chat.avatarUrl}
        alt={chat.name}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-full object-cover shrink-0 border border-[#E5E7EB] bg-[#F4F4F6]`}
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
        }}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-full bg-[#111827] text-white text-[11px] font-semibold flex items-center justify-center shrink-0`}
    >
      {getInitials(chat.name)}
    </div>
  );
}

function renderMessageMedia(
  m: ClawChat['messages'][number],
  outbound: boolean
) {
  if (!m.mediaUrl) return null;
  if (m.mediaType === 'image' || m.mediaType === 'sticker') {
    return (
      <a href={m.mediaUrl} target="_blank" rel="noreferrer" className="block mb-1.5">
        <img
          src={m.mediaUrl}
          alt={m.fileName || 'WhatsApp image'}
          className="max-w-full sm:max-w-[260px] max-h-[260px] rounded-xl object-cover border border-black/10"
        />
      </a>
    );
  }
  if (m.mediaType === 'video') {
    return (
      <video
        src={m.mediaUrl}
        controls
        preload="metadata"
        className="max-w-full sm:max-w-[280px] max-h-[240px] rounded-xl mb-1.5 bg-black"
      />
    );
  }
  if (m.mediaType === 'audio') {
    return (
      <audio
        src={m.mediaUrl}
        controls
        preload="metadata"
        className="max-w-full sm:max-w-[250px] h-9 mb-1.5"
      />
    );
  }
  if (m.mediaType === 'document') {
    return (
      <a
        href={m.mediaUrl}
        target="_blank"
        rel="noreferrer"
        className={`flex items-center gap-2 px-3 py-2 rounded-xl mb-1.5 text-xs font-medium border ${
          outbound
            ? 'bg-white/10 border-white/20 text-white hover:bg-white/15'
            : 'bg-[#F8F9FA] border-[#E5E7EB] text-[#111827] hover:bg-[#F3F4F6]'
        }`}
      >
        <FileText className="w-4 h-4 shrink-0" />
        <span className="truncate">{m.fileName || 'Open document'}</span>
      </a>
    );
  }
  return null;
}

function renderInlineLinks(text: string, keyPrefix: string, inverse: boolean): React.ReactNode {
  const urlRe = /(https?:\/\/[^\s<>]+)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = urlRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const rawUrl = match[1];
    const trimmedUrl = rawUrl.replace(/[.,!?;:)\]]+$/, '');
    const trailing = rawUrl.slice(trimmedUrl.length);
    if (trimmedUrl) {
      parts.push(
        <a
          key={`${keyPrefix}-link-${idx++}`}
          href={trimmedUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={
            inverse
              ? 'underline text-emerald-300 hover:text-emerald-200 break-all'
              : 'underline text-emerald-700 hover:text-emerald-800 break-all'
          }
        >
          {trimmedUrl}
        </a>
      );
    }
    if (trailing) {
      parts.push(trailing);
    }
    lastIndex = urlRe.lastIndex;
  }
  if (lastIndex === 0) return text;
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function renderWhatsAppFormattedText(text: string, inverse = false): React.ReactNode {
  if (!text) return null;
  const lines = text.split('\n');
  const tokenRe =
    /(https?:\/\/[^\s<>]+)|`([^`\n]+)`|\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*|\*([^\s*](?:[^*\n]*?[^\s*])?)\*|(^|[^\w])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=$|[^\w])/g;

  return lines.map((line, lineIdx) => {
    const nodes: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let tokenIdx = 0;
    tokenRe.lastIndex = 0;

    while ((match = tokenRe.exec(line)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(line.slice(lastIndex, match.index));
      }
      const [full, urlMatch, codeMatch, doubleBoldMatch, boldMatch, italicPrefix, italicMatch] =
        match;

      if (urlMatch) {
        const trimmedUrl = urlMatch.replace(/[.,!?;:)\]]+$/, '');
        const trailing = urlMatch.slice(trimmedUrl.length);
        if (trimmedUrl) {
          nodes.push(
            <a
              key={`l${lineIdx}-u${tokenIdx++}`}
              href={trimmedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={
                inverse
                  ? 'underline text-emerald-300 hover:text-emerald-200 break-all'
                  : 'underline text-emerald-700 hover:text-emerald-800 break-all'
              }
            >
              {trimmedUrl}
            </a>
          );
        }
        if (trailing) nodes.push(trailing);
      } else if (codeMatch !== undefined) {
        nodes.push(
          <code
            key={`l${lineIdx}-c${tokenIdx++}`}
            className={`px-1 py-0.5 rounded font-mono text-[0.9em] break-all ${
              inverse ? 'bg-white/15 text-emerald-200' : 'bg-[#F3F4F6] text-[#111827]'
            }`}
          >
            {codeMatch}
          </code>
        );
      } else if (doubleBoldMatch !== undefined || boldMatch !== undefined) {
        const boldText = doubleBoldMatch ?? boldMatch ?? '';
        nodes.push(
          <strong key={`l${lineIdx}-b${tokenIdx++}`} className="font-semibold">
            {renderInlineLinks(boldText, `l${lineIdx}-b${tokenIdx}`, inverse)}
          </strong>
        );
      } else if (italicMatch !== undefined) {
        if (italicPrefix) nodes.push(italicPrefix);
        nodes.push(
          <em key={`l${lineIdx}-i${tokenIdx++}`} className="italic">
            {renderInlineLinks(italicMatch, `l${lineIdx}-i${tokenIdx}`, inverse)}
          </em>
        );
      } else {
        nodes.push(full);
      }

      lastIndex = tokenRe.lastIndex;
    }

    if (lastIndex < line.length) {
      nodes.push(line.slice(lastIndex));
    }

    return (
      <React.Fragment key={`line-${lineIdx}`}>
        {nodes}
        {lineIdx < lines.length - 1 ? '\n' : null}
      </React.Fragment>
    );
  });
}

function QuantumClawMark({ size = 34 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-xl bg-[#111827] flex items-center justify-center shadow-xs shrink-0"
    >
      <svg
        width={Math.round(size * 0.56)}
        height={Math.round(size * 0.56)}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M12 3C7.03 3 3 7.03 3 12C3 16.97 7.03 21 12 21C14.12 21 16.07 20.26 17.61 19.03"
          stroke="#10B981"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M15.5 8.5L19.5 4.5M14 14L20 20"
          stroke="#10B981"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="2.7" fill="#FFFFFF" />
      </svg>
    </div>
  );
}

export default function Q1App() {
  const [workspace, setWorkspace] = useState<ClawWorkspace | null>(null);
  const [bridge, setBridge] = useState<BridgeStatus>({
    running: false,
    waLoggedIn: false,
    waState: 'checking',
  });
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<PrimaryTab>('today');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('personalization');
  const [previewWorkspace, setPreviewWorkspace] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone?: 'neutral' | 'success' | 'error' } | null>(
    null
  );

  // Onboarding state
  const [onboardingStep, setOnboardingStep] = useState<'phone' | 'qr'>('phone');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneInput, setPhoneInput] = useState('');
  const [qrTick, setQrTick] = useState(Date.now());
  const [qrImageError, setQrImageError] = useState(false);
  const [bridgeBusy, setBridgeBusy] = useState(false);

  // Today 3-pane state
  const [mobileTodayPane, setMobileTodayPane] = useState<'feed' | 'chat' | 'assistant'>('feed');
  const [todayFilter, setTodayFilter] = useState<'all' | 'needs_you' | 'waiting' | 'later' | 'done'>('all');
  const [todaySearch, setTodaySearch] = useState('');
  const [extractingMatters, setExtractingMatters] = useState(false);
  const [todayStatus, setTodayStatus] = useState<'open' | 'done'>('open');
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [polishingDraft, setPolishingDraft] = useState(false);
  const [approvalsExpanded, setApprovalsExpanded] = useState(true);
  const [assistantInput, setAssistantInput] = useState('');
  const [assistantBusy, setAssistantBusy] = useState(false);

  // Inbox state
  const [mobileInboxPane, setMobileInboxPane] = useState<'list' | 'thread' | 'assistant'>('list');
  const [inboxQuery, setInboxQuery] = useState('');
  const [inboxPermFilter, setInboxPermFilter] = useState<'all' | ChatPermission>('all');
  const [inboxChatId, setInboxChatId] = useState<string | null>(null);
  const [inboxReply, setInboxReply] = useState('');
  const [showArchivedInbox, setShowArchivedInbox] = useState(false);
  const [sendAsAssistant, setSendAsAssistant] = useState(false);

  // Work state (Missions + Automations)
  const [missionModalOpen, setMissionModalOpen] = useState(false);
  const [automationModalOpen, setAutomationModalOpen] = useState(false);
  const [newMission, setNewMission] = useState({
    title: '',
    goal: '',
    targetName: '',
    targetPhone: '',
    deadlineIst: 'Tomorrow 6:00 PM IST',
    checkInIntervalHours: 24,
    requireApproval: true,
  });
  const [newAuto, setNewAuto] = useState({
    name: '',
    description: '',
    type: 'custom_prompt' as ClawAutomation['type'],
    scheduleTimeIst: '09:30',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as ClawAutomation['days'],
    prompt: '',
  });

  // Apps state
  const [customAppOpen, setCustomAppOpen] = useState(false);
  const [customAppForm, setCustomAppForm] = useState({
    name: '',
    endpointUrl: '',
    description: '',
  });

  // MCP state
  const [mcpClientName, setMcpClientName] = useState('Claude');
  const [mcpScope, setMcpScope] = useState<McpScope>('read_only');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Settings: Personalization
  const [settingsDraft, setSettingsDraft] = useState<Partial<ClawSettings>>({});
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [savingSettings, setSavingSettings] = useState(false);

  // Settings: Browser Vault
  const [vaultForm, setVaultForm] = useState({
    alias: '',
    origin: '',
    username: '',
    password: '',
  });
  const [showVaultPassword, setShowVaultPassword] = useState(false);

  // Settings: Permissions
  const [newHardRule, setNewHardRule] = useState('');
  const [blockChatSelect, setBlockChatSelect] = useState('');

  // Settings: Skills
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillInstructionDraft, setSkillInstructionDraft] = useState('');
  const [newSkillOpen, setNewSkillOpen] = useState(false);
  const [newSkillForm, setNewSkillForm] = useState({
    name: '',
    description: '',
    instructions: '',
  });

  // Settings: Account Danger Zone
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [resettingWorkspace, setResettingWorkspace] = useState(false);

  const assistantEndRef = useRef<HTMLDivElement | null>(null);
  const initializedOnboardingRef = useRef(false);

  const showToast = useCallback((text: string, tone: 'neutral' | 'success' | 'error' = 'neutral') => {
    setToast({ text, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);

  const copyText = useCallback(
    async (value: string, id: string, label = 'Copied to clipboard') => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedId(id);
        showToast(label, 'success');
        setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
      } catch {
        showToast('Unable to copy', 'error');
      }
    },
    [showToast]
  );

  const fetchWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace', { cache: 'no-store' });
      const data = await res.json();
      if (data?.ok && data.workspace) {
        const ws = data.workspace as ClawWorkspace;
        setWorkspace(ws);
        setSettingsDraft((prev) => prev ?? ws.settings);

        if (!initializedOnboardingRef.current) {
          initializedOnboardingRef.current = true;
          const savedPhone = (ws.settings.ownerPhone || '').replace(/\D/g, '');
          if (savedPhone.length >= 10) {
            if (savedPhone.startsWith('91') && savedPhone.length > 10) {
              setCountryCode('+91');
              setPhoneInput(savedPhone.slice(2));
            } else {
              setPhoneInput(savedPhone);
            }
            setOnboardingStep('qr');
          }
        }
      }
    } catch {
      // silent retry on next poll
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchBridge = useCallback(async () => {
    try {
      const res = await fetch('/api/wa-bridge', { cache: 'no-store' });
      const data = (await res.json()) as BridgeStatus;
      setBridge({
        ok: data.ok,
        running: Boolean(data.running),
        waLoggedIn: Boolean(data.waLoggedIn),
        waState: data.waState,
        phone: data.phone,
        syncProgress: data.syncProgress,
      });
    } catch {
      setBridge({ running: false, waLoggedIn: false, waState: 'offline' });
    }
  }, []);

  useEffect(() => {
    fetchWorkspace();
    fetchBridge();
    const interval = setInterval(() => {
      fetchBridge();
      fetchWorkspace();
    }, 6000);
    return () => clearInterval(interval);
  }, [fetchWorkspace, fetchBridge]);

  // Immediately load synced chats the moment WhatsApp finishes connecting
  useEffect(() => {
    if (bridge.waLoggedIn) {
      fetchWorkspace();
    }
  }, [bridge.waLoggedIn, fetchWorkspace]);

  // Auto-refresh QR while on onboarding QR step and not logged in
  useEffect(() => {
    if (bridge.waLoggedIn || activeTab === 'settings' || previewWorkspace || onboardingStep !== 'qr') {
      return;
    }
    const timer = setInterval(() => {
      setQrImageError(false);
      setQrTick(Date.now());
    }, 4500);
    return () => clearInterval(timer);
  }, [bridge.waLoggedIn, activeTab, previewWorkspace, onboardingStep]);

  const mutateWorkspace = useCallback(
    async (
      payload: Record<string, unknown>,
      optimistic?: (prev: ClawWorkspace) => ClawWorkspace,
      successMsg?: string
    ) => {
      if (optimistic) {
        setWorkspace((prev) => (prev ? optimistic(prev) : prev));
      }
      try {
        const res = await fetch('/api/workspace', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data?.workspace) {
          setWorkspace(data.workspace as ClawWorkspace);
          setSettingsDraft((data.workspace as ClawWorkspace).settings);
        }
        if (data?.ok === false && data?.error) {
          showToast(data.error, 'error');
          return { ok: false, data };
        }
        if (successMsg) showToast(successMsg, 'success');
        return { ok: true, data };
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Request failed', 'error');
        return { ok: false, data: null };
      }
    },
    [showToast]
  );

  const callBridge = useCallback(
    async (action: string, extra: Record<string, unknown> = {}) => {
      setBridgeBusy(true);
      try {
        const res = await fetch('/api/wa-bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...extra }),
        });
        const data = await res.json().catch(() => ({}));
        await fetchBridge();
        if (action === 'sync-chats' || action === 'sync-chat') {
          await fetchWorkspace();
        }
        return { ok: res.ok && data?.ok !== false, data };
      } catch {
        return { ok: false, data: null };
      } finally {
        setBridgeBusy(false);
      }
    },
    [fetchBridge, fetchWorkspace]
  );

  // Derived collections with safe defaults
  const chats = useMemo(() => workspace?.chats ?? [], [workspace]);
  const approvals = useMemo(() => workspace?.approvals ?? [], [workspace]);
  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'pending'),
    [approvals]
  );
  const missions = useMemo(() => workspace?.missions ?? [], [workspace]);
  const automations = useMemo(() => workspace?.automations ?? [], [workspace]);
  const vaultLogins = useMemo(() => workspace?.vaultLogins ?? [], [workspace]);
  const mcpClients = useMemo(() => workspace?.mcpClients ?? [], [workspace]);
  const connectedApps = useMemo(() => {
    const existing = workspace?.connectedApps ?? [];
    return existing.length > 0 ? existing : DEFAULT_APPS;
  }, [workspace]);
  const assistantSkills = useMemo(() => {
    const existing = workspace?.assistantSkills ?? [];
    return existing.length > 0 ? existing : DEFAULT_BUILTIN_SKILLS;
  }, [workspace]);
  const hardRules = useMemo(() => workspace?.settings?.hardRules ?? [], [workspace]);
  const agentHistory = useMemo(() => workspace?.agentHistory ?? [], [workspace]);

  // Visible chats for Today (strictly excludes blocked, archived, and promotional/automated messages)
  const todayChats = useMemo(() => {
    return chats
      .filter((c) => c.permission !== 'blocked' && !c.archived && !c.isPromotional)
      .filter((c) => (todayStatus === 'done' ? Boolean(c.taskDone) : !c.taskDone))
      .filter((c) => (todayFilter === 'needs_you' ? c.triage === 'needs_you' : true));
  }, [chats, todayStatus, todayFilter]);

  const groupedToday = useMemo(() => {
    const needs_you = todayChats.filter((c) => c.triage === 'needs_you');
    const waiting = todayChats.filter((c) => c.triage === 'waiting');
    const later = todayChats.filter((c) => c.triage === 'later');
    return { needs_you, waiting, later };
  }, [todayChats]);

  const selectedChat = useMemo(() => {
    if (selectedChatId) {
      const found = chats.find((c) => c.id === selectedChatId);
      if (found) return found;
    }
    return todayChats[0] ?? chats.find((c) => c.permission !== 'blocked') ?? null;
  }, [chats, selectedChatId, todayChats]);

  // Pre-fill reply composer if a pending approval draft exists for selectedChat
  const matchingDraftForSelected = useMemo(() => {
    if (!selectedChat) return null;
    const cleanPhone = selectedChat.phone.replace(/\D/g, '');
    return (
      pendingApprovals.find((a) => {
        const draftPhone = a.targetPhone.replace(/\D/g, '');
        return (
          (cleanPhone && draftPhone && (draftPhone.endsWith(cleanPhone) || cleanPhone.endsWith(draftPhone))) ||
          a.targetName.toLowerCase() === selectedChat.name.toLowerCase()
        );
      }) ?? null
    );
  }, [selectedChat, pendingApprovals]);

  useEffect(() => {
    if (matchingDraftForSelected) {
      setReplyText(matchingDraftForSelected.message);
    } else {
      setReplyText('');
    }
  }, [selectedChat?.id, matchingDraftForSelected?.id]);

  // Scroll assistant panel on new history
  useEffect(() => {
    assistantEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agentHistory.length, mobileTodayPane]);

  // Inbox filtered chats (hides archived unless opt-in toggled, and hides promotional spam unless searched)
  const archivedChatsCount = useMemo(
    () => chats.filter((c) => Boolean(c.archived)).length,
    [chats]
  );
  const filteredPromosCount = useMemo(
    () => chats.filter((c) => !c.archived && Boolean(c.isPromotional)).length,
    [chats]
  );
  const filteredInboxChats = useMemo(() => {
    const q = inboxQuery.trim().toLowerCase();
    return chats.filter((c) => {
      if (showArchivedInbox) {
        if (!c.archived) return false;
      } else {
        if (c.archived) return false;
      }
      if (!q && c.isPromotional) return false;
      if (inboxPermFilter !== 'all' && c.permission !== inboxPermFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q)
      );
    });
  }, [chats, inboxQuery, inboxPermFilter]);

  const selectedInboxChat = useMemo(() => {
    if (inboxChatId) {
      const found = chats.find((c) => c.id === inboxChatId);
      if (found) return found;
    }
    return filteredInboxChats[0] ?? null;
  }, [chats, inboxChatId, filteredInboxChats]);

  const todayThreadRef = useRef<HTMLDivElement | null>(null);
  const inboxThreadRef = useRef<HTMLDivElement | null>(null);

  // Always jump to the newest message at the bottom when opening or switching chats (just like WhatsApp)
  useEffect(() => {
    if (activeTab !== 'today') return;
    const el = todayThreadRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [activeTab, mobileTodayPane, selectedChat?.id, selectedChat?.messages.length]);

  useEffect(() => {
    if (activeTab !== 'inbox') return;
    const el = inboxThreadRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [activeTab, mobileInboxPane, selectedInboxChat?.id, selectedInboxChat?.messages.length]);

  // Work groupings
  const workGroups = useMemo(() => {
    const needsYouMissions = missions.filter(
      (m) => m.status === 'escalated' || m.status === 'waiting_reply'
    );
    const inProgressMissions = missions.filter((m) => m.status === 'active');
    const pausedMissions = missions.filter((m) => m.status === 'paused' || m.status === 'completed');

    const briefings = automations.filter(
      (a) => a.active && (a.type === 'morning_briefing' || a.type === 'commitment_digest')
    );
    const activeCustomAutos = automations.filter(
      (a) => a.active && a.type !== 'morning_briefing' && a.type !== 'commitment_digest'
    );
    const pausedAutos = automations.filter((a) => !a.active);

    return {
      needsYouMissions,
      inProgressMissions,
      pausedMissions,
      briefings,
      activeCustomAutos,
      pausedAutos,
    };
  }, [missions, automations]);

  // Handlers
  const handleContinuePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length < 7) {
      showToast('Enter a valid WhatsApp phone number', 'error');
      return;
    }
    const prefix = countryCode.replace(/\D/g, '');
    const fullPhone = digits.startsWith(prefix) ? digits : `${prefix}${digits}`;
    await mutateWorkspace(
      { action: 'update_settings', settings: { ownerPhone: fullPhone } },
      (prev) => ({
        ...prev,
        settings: { ...prev.settings, ownerPhone: fullPhone },
      })
    );
    setOnboardingStep('qr');
    setQrImageError(false);
    setQrTick(Date.now());
    await callBridge('open');
  };

  const handleMarkDone = async (chat: ClawChat, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const nextDone = !chat.taskDone;
    await mutateWorkspace(
      { action: 'set_chat_done', chatId: chat.id, done: nextDone },
      (prev) => ({
        ...prev,
        chats: prev.chats.map((c) => (c.id === chat.id ? { ...c, taskDone: nextDone } : c)),
      }),
      nextDone ? `Marked ${chat.name} done` : `Reopened ${chat.name}`
    );
  };

  const handleSnoozeChat = async (chat: ClawChat, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await mutateWorkspace(
      { action: 'snooze_chat', chatId: chat.id, snoozedUntil: tomorrow },
      (prev) => ({
        ...prev,
        chats: prev.chats.map((c) =>
          c.id === chat.id ? { ...c, triage: 'later', snoozedUntil: tomorrow } : c
        ),
      }),
      `Snoozed ${chat.name} for 24h`
    );
    await mutateWorkspace({ action: 'set_chat_triage', chatId: chat.id, triage: 'later' });
  };

  const handleSendReply = async (chat: ClawChat, text: string, clearFn: () => void) => {
    let trimmed = text.trim();
    if (!trimmed) return;
    if (workspace?.settings?.globalSendPolicy === 'never') {
      showToast('Sending is paused in Permissions (Never)', 'error');
      return;
    }
    if (sendAsAssistant && !/\b(assistant|qone|on behalf of)\b/i.test(trimmed)) {
      const ownerName = workspace?.settings?.ownerName || 'my manager';
      trimmed = `Hi — this is ${workspace?.settings?.brandName || 'Qone'}, ${ownerName}'s assistant. ${trimmed}`;
    }
    setSendingReply(true);
    try {
      // If a pending approval matches this chat, resolve & send it
      if (matchingDraftForSelected && chat.id === selectedChat?.id) {
        const res = await mutateWorkspace(
          {
            action: 'resolve_approval',
            id: matchingDraftForSelected.id,
            decision: 'approve',
            message: trimmed,
          },
          undefined,
          `Approved & sent to ${chat.name}`
        );
        if (res.ok) clearFn();
        return;
      }

      const res = await callBridge('send-direct', {
        phone: chat.phone,
        message: trimmed,
      });
      if (res.ok) {
        clearFn();
        showToast(`Sent to ${chat.name}`, 'success');
        await fetchWorkspace();
      } else {
        showToast('WhatsApp bridge is offline — message not sent', 'error');
      }
    } finally {
      setSendingReply(false);
    }
  };

  const handleResolveApproval = async (draft: ApprovalDraft, decision: 'approve' | 'reject') => {
    await mutateWorkspace(
      { action: 'resolve_approval', id: draft.id, decision },
      (prev) => ({
        ...prev,
        approvals: prev.approvals.map((a) =>
          a.id === draft.id
            ? { ...a, status: decision === 'approve' ? 'approved_sent' : 'rejected' }
            : a
        ),
      }),
      decision === 'approve' ? `Sent draft to ${draft.targetName}` : 'Draft rejected'
    );
  };

  const runQuickAskQone = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt || assistantBusy) return;
      setActiveTab('today');
      setMobileTodayPane('assistant');
      setAssistantBusy(true);
      try {
        const res = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            senderName: workspace?.settings?.ownerName || 'Owner',
            senderPhone: workspace?.settings?.ownerPhone || '',
            source: 'web_agent',
          }),
        });
        const data = await res.json();
        if (data?.state) {
          setWorkspace(data.state as ClawWorkspace);
        } else {
          await fetchWorkspace();
        }
        if (data?.ok) {
          showToast('Qone replied', 'success');
        } else if (data?.error) {
          showToast(data.error, 'error');
        }
      } catch {
        showToast('Assistant request failed', 'error');
      } finally {
        setAssistantBusy(false);
      }
    },
    [assistantBusy, fetchWorkspace, showToast, workspace?.settings?.ownerName, workspace?.settings?.ownerPhone]
  );

  const handleIgnoreSelectedChat = useCallback(
    async (chatId: string, currentlyIgnored: boolean) => {
      await mutateWorkspace(
        { action: currentlyIgnored ? 'unignore_chat' : 'ignore_chat', chatId },
        undefined,
        currentlyIgnored ? 'Chat unsilenced' : 'Chat silenced (/ignore)'
      );
      await fetchWorkspace();
    },
    [fetchWorkspace, mutateWorkspace]
  );

  const androidBridge = useQoneAndroidBridge({
    onNavigate: (tab) => {
      if (tab === 'today' || tab === 'inbox' || tab === 'work' || tab === 'apps' || tab === 'mcp' || tab === 'settings') {
        setActiveTab(tab);
      }
    },
    onVoiceCommand: (text) => {
      setActiveTab('today');
      setMobileTodayPane('assistant');
      setAssistantInput(text);
      void runQuickAskQone(text);
    },
    onSharedText: (shared) => {
      const prompt = `I shared this from another app — summarize it or tell me what action I should take:\n\n${shared}`;
      setActiveTab('today');
      setMobileTodayPane('assistant');
      setAssistantInput(prompt);
      void runQuickAskQone(prompt);
    },
    onShortcutAction: (action) => {
      if (action === 'briefing') {
        setActiveTab('today');
        setMobileTodayPane('assistant');
        void runQuickAskQone('Give me my morning briefing right now');
      } else if (action === 'ask') {
        setActiveTab('today');
        setMobileTodayPane('assistant');
      }
    },
  });

  const handleAssistantSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = assistantInput.trim();
    if (!prompt || assistantBusy) return;
    setAssistantInput('');
    setAssistantBusy(true);

    const contextualPrompt = selectedChat
      ? `[Context: Chat with ${selectedChat.name} (${selectedChat.phone}), triage=${selectedChat.triage}] ${prompt}`
      : prompt;

    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: contextualPrompt,
          senderName: workspace?.settings?.ownerName || 'Owner',
          senderPhone: workspace?.settings?.ownerPhone || '',
          source: 'web_agent',
        }),
      });
      const data = await res.json();
      if (data?.state) {
        setWorkspace(data.state as ClawWorkspace);
      } else {
        await fetchWorkspace();
      }
      if (!data?.ok && data?.error) {
        showToast(data.error, 'error');
      }
    } catch {
      showToast('Assistant request failed', 'error');
    } finally {
      setAssistantBusy(false);
    }
  };

  const handleCreateMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMission.title.trim() || !newMission.goal.trim()) return;
    await mutateWorkspace(
      { action: 'create_mission', mission: newMission },
      undefined,
      'Mission created'
    );
    setMissionModalOpen(false);
    setNewMission({
      title: '',
      goal: '',
      targetName: '',
      targetPhone: '',
      deadlineIst: 'Tomorrow 6:00 PM IST',
      checkInIntervalHours: 24,
      requireApproval: true,
    });
  };

  const handleCreateAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAuto.name.trim()) return;
    await mutateWorkspace(
      { action: 'save_automation', automation: newAuto },
      undefined,
      'Automation saved'
    );
    setAutomationModalOpen(false);
    setNewAuto({
      name: '',
      description: '',
      type: 'custom_prompt',
      scheduleTimeIst: '09:30',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      prompt: '',
    });
  };

  const handleExtractMatters = async () => {
    if (extractingMatters) return;
    setExtractingMatters(true);
    try {
      const res = await fetch('/api/matters/extract', { method: 'POST' });
      const data = await res.json();
      if (data?.ok && data.workspace) {
        setWorkspace(data.workspace as ClawWorkspace);
        showToast(`Extracted ${data.count || 0} open matters`, 'success');
      } else {
        showToast(data?.error || 'Could not extract matters', 'error');
      }
    } catch {
      showToast('Failed to extract matters', 'error');
    } finally {
      setExtractingMatters(false);
    }
  };

  const handleToggleMatterDone = async (matterId: string, nextDone: boolean, e: React.MouseEvent) => {
    e.stopPropagation();
    await mutateWorkspace(
      { action: 'toggle_matter_done', matterId, done: nextDone },
      (prev) => ({
        ...prev,
        matters: (prev.matters || []).map((m) => (m.id === matterId ? { ...m, done: nextDone } : m)),
      }),
      nextDone ? 'Marked done' : 'Reopened'
    );
  };

  const handlePolishDraft = async (
    rawText: string,
    chat: ClawChat | null,
    onResult: (polished: string) => void
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed || polishingDraft) return;
    setPolishingDraft(true);
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Rewrite and polish this WhatsApp reply to ${chat?.name || 'my contact'} so it sounds natural, warm, concise, and professional. Return ONLY the polished message text with no quotes or explanation:\n\n${trimmed}`,
          source: 'web_agent',
        }),
      });
      const data = await res.json();
      const polished = String(data?.reply || '').trim().replace(/^["']|["']$/g, '');
      if (polished && !polished.startsWith('*Matching WhatsApp')) {
        onResult(polished);
        showToast('Draft polished', 'success');
      } else {
        // Clean local polish fallback (capitalize + clean spacing)
        const clean = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
        onResult(clean);
      }
    } catch {
      showToast('Could not polish draft', 'error');
    } finally {
      setPolishingDraft(false);
    }
  };

  const handleToggleApp = async (app: ConnectedApp) => {
    const nextConnected = !app.connected;
    if (nextConnected && app.category === 'Google') {
      window.location.href = '/api/oauth/google/start';
      return;
    }
    await mutateWorkspace(
      { action: 'toggle_app', id: app.id, connected: nextConnected, app },
      (prev) => {
        const list = prev.connectedApps?.length ? prev.connectedApps : DEFAULT_APPS;
        return {
          ...prev,
          connectedApps: list.map((a) =>
            a.id === app.id
              ? {
                  ...a,
                  connected: nextConnected,
                  connectedAt: nextConnected ? new Date().toISOString() : undefined,
                }
              : a
          ),
        };
      },
      nextConnected ? `Connected ${app.name}` : `Disconnected ${app.name}`
    );
  };

  const handleAddCustomApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customAppForm.name.trim() || !customAppForm.endpointUrl.trim()) return;
    const created: ConnectedApp = {
      id: `app-custom-${Date.now()}`,
      name: customAppForm.name.trim(),
      category: 'Custom MCP',
      description: customAppForm.description.trim() || 'Custom MCP server integration',
      endpointUrl: customAppForm.endpointUrl.trim(),
      connected: true,
      connectedAt: new Date().toISOString(),
    };
    await mutateWorkspace(
      { action: 'add_custom_app', app: created },
      (prev) => ({
        ...prev,
        connectedApps: [...(prev.connectedApps?.length ? prev.connectedApps : DEFAULT_APPS), created],
      }),
      `Added ${created.name}`
    );
    setCustomAppForm({ name: '', endpointUrl: '', description: '' });
    setCustomAppOpen(false);
  };

  const handleGenerateMcpGrant = async () => {
    const name = mcpClientName.trim() || 'External Client';
    const token = `qclaw_${Math.random().toString(36).slice(2, 10)}${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    const grant: McpClientGrant = {
      id: `mcp-${Date.now()}`,
      clientName: name,
      scope: mcpScope,
      token,
      createdAt: new Date().toISOString(),
    };
    await mutateWorkspace(
      { action: 'create_mcp_client', clientName: name, scope: mcpScope, grant },
      (prev) => ({
        ...prev,
        mcpClients: [grant, ...(prev.mcpClients ?? [])],
      }),
      `Generated ${mcpScope === 'read_only' ? 'Read only' : 'Read & write'} grant for ${name}`
    );
  };

  const handleRevokeMcpGrant = async (id: string) => {
    await mutateWorkspace(
      { action: 'revoke_mcp_client', id },
      (prev) => ({
        ...prev,
        mcpClients: (prev.mcpClients ?? []).filter((g) => g.id !== id),
      }),
      'MCP grant revoked'
    );
  };

  const handleSaveVaultLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultForm.alias.trim() || !vaultForm.origin.trim() || !vaultForm.username.trim()) {
      showToast('Alias, website origin, and username are required', 'error');
      return;
    }
    const login: VaultLogin = {
      id: `vault-${Date.now()}`,
      alias: vaultForm.alias.trim(),
      origin: vaultForm.origin.trim(),
      username: vaultForm.username.trim(),
      passwordMasked: '••••••••••••',
      createdAt: new Date().toISOString(),
    };
    await mutateWorkspace(
      {
        action: 'add_vault_login',
        login: { ...vaultForm },
      },
      (prev) => {
        const existing = (prev.vaultLogins ?? []).filter(
          (v) => v.alias.toLowerCase() !== login.alias.toLowerCase()
        );
        return { ...prev, vaultLogins: [login, ...existing] };
      },
      `Saved login for ${login.alias}`
    );
    setVaultForm({ alias: '', origin: '', username: '', password: '' });
  };

  const handleDeleteVaultLogin = async (id: string) => {
    await mutateWorkspace(
      { action: 'delete_vault_login', id },
      (prev) => ({
        ...prev,
        vaultLogins: (prev.vaultLogins ?? []).filter((v) => v.id !== id),
      }),
      'Removed login from vault'
    );
  };

  const handleSavePersonalization = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    await mutateWorkspace(
      { action: 'update_settings', settings: settingsDraft },
      (prev) => ({ ...prev, settings: { ...prev.settings, ...settingsDraft } }),
      'Personalization saved'
    );
    setSavingSettings(false);
  };

  const handleAddHardRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const rule = newHardRule.trim();
    if (!rule) return;
    const nextRules = [...hardRules, rule];
    setNewHardRule('');
    await mutateWorkspace(
      { action: 'update_hard_rules', hardRules: nextRules },
      (prev) => ({ ...prev, settings: { ...prev.settings, hardRules: nextRules } }),
      'Hard rule added'
    );
  };

  const handleRemoveHardRule = async (idx: number) => {
    const nextRules = hardRules.filter((_, i) => i !== idx);
    await mutateWorkspace(
      { action: 'update_hard_rules', hardRules: nextRules },
      (prev) => ({ ...prev, settings: { ...prev.settings, hardRules: nextRules } }),
      'Hard rule removed'
    );
  };

  const handleSaveSkill = async (skill: AssistantSkill) => {
    await mutateWorkspace(
      { action: 'save_assistant_skill', skill },
      (prev) => {
        const list = prev.assistantSkills?.length ? prev.assistantSkills : DEFAULT_BUILTIN_SKILLS;
        const exists = list.some((s) => s.id === skill.id);
        return {
          ...prev,
          assistantSkills: exists
            ? list.map((s) => (s.id === skill.id ? skill : s))
            : [skill, ...list],
        };
      },
      `Saved ${skill.name}`
    );
  };

  const handleDeleteSkill = async (id: string) => {
    await mutateWorkspace(
      { action: 'delete_assistant_skill', id },
      (prev) => ({
        ...prev,
        assistantSkills: (prev.assistantSkills ?? []).filter((s) => s.id !== id),
      }),
      'Skill deleted'
    );
  };

  const handleResetWorkspace = async () => {
    if (deleteConfirm !== 'DELETE') return;
    setResettingWorkspace(true);
    try {
      await mutateWorkspace({ action: 'reset_account', confirm: 'DELETE' }, undefined, 'Workspace reset');
      setDeleteConfirm('');
      await fetchWorkspace();
    } finally {
      setResettingWorkspace(false);
    }
  };

  const showOnboardingGate =
    !bridge.waLoggedIn && !previewWorkspace && activeTab !== 'settings';

  const ownerInitials = getInitials(workspace?.settings?.ownerName);
  const mcpEndpointUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : 'http://localhost:3010/api/mcp';

  const navItems: { id: PrimaryTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    {
      id: 'today',
      label: 'Today',
      icon: <Sun className="w-[18px] h-[18px]" />,
      badge: pendingApprovals.length > 0 ? pendingApprovals.length : undefined,
    },
    { id: 'inbox', label: 'Inbox', icon: <Inbox className="w-[18px] h-[18px]" /> },
    { id: 'work', label: 'Work', icon: <Layers className="w-[18px] h-[18px]" /> },
    { id: 'apps', label: 'Apps', icon: <LayoutGrid className="w-[18px] h-[18px]" /> },
    { id: 'mcp', label: 'MCP', icon: <Link2 className="w-[18px] h-[18px]" /> },
  ];

  const settingsNav: { id: SettingsSubTab; label: string }[] = [
    { id: 'personalization', label: 'Personalization' },
    { id: 'vault', label: 'Browser Vault' },
    { id: 'permissions', label: 'Permissions' },
    { id: 'skills', label: 'Skills' },
    { id: 'usage', label: 'Usage' },
    { id: 'billing', label: 'Plans & Billing' },
    { id: 'account', label: 'Account' },
  ];

  if (loading && !workspace) {
    return (
      <div className="h-[100dvh] w-full max-w-[100vw] bg-white flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-[#6B7280]">
          <Loader2 className="w-4 h-4 animate-spin text-[#111827]" />
          <span>Loading Qone…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full max-w-[100vw] bg-white text-[#111827] flex overflow-hidden">
      {/* PRIMARY LEFT VERTICAL ICON RAIL (68px desktop, replaced by MobileBottomNav on phones) */}
      <aside className="hidden md:flex w-[68px] shrink-0 bg-white border-r border-[#E5E7EB] flex-col items-center justify-between py-3.5 select-none z-20">
        {/* Top Brand + Workspace Tabs */}
        <div className="flex flex-col items-center gap-4 w-full px-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('today')}
            title="Qone — Today & Self-Chat"
            className="hover:opacity-90 transition-opacity cursor-pointer"
          >
            <QuantumClawMark size={36} />
          </button>

          <nav className="flex flex-col items-center gap-1 w-full">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#F4F4F6] text-[#111827] font-medium'
                      : 'text-[#6B7280] hover:bg-[#F8F9FA] hover:text-[#111827]'
                  }`}
                >
                  {item.icon}
                  <span className="text-[11px] leading-none tracking-[-0.01em]">{item.label}</span>
                  {item.badge ? (
                    <span className="absolute top-1.5 right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#111827] text-white text-[9px] font-semibold flex items-center justify-center">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}

            <a
              href="/browser"
              title="Qone Live Cloud Browser (Login & OTP Takeover)"
              className="w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors text-[#6B7280] hover:bg-[#F8F9FA] hover:text-[#111827]"
            >
              <Globe className="w-[18px] h-[18px]" />
              <span className="text-[11px] leading-none tracking-[-0.01em]">Browser</span>
            </a>
          </nav>
        </div>

        {/* Bottom Utility Stack */}
        <div className="flex flex-col items-center gap-1.5 w-full px-1.5 relative">
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-[#F4F4F6] text-[#111827] font-medium'
                : 'text-[#6B7280] hover:bg-[#F8F9FA] hover:text-[#111827]'
            }`}
          >
            <Settings className="w-[18px] h-[18px]" />
            <span className="text-[11px] leading-none">Settings</span>
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen((v) => !v)}
            className={`w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              helpOpen
                ? 'bg-[#F4F4F6] text-[#111827]'
                : 'text-[#6B7280] hover:bg-[#F8F9FA] hover:text-[#111827]'
            }`}
            title="WhatsApp Commands Cheat Sheet"
          >
            <HelpCircle className="w-[18px] h-[18px]" />
            <span className="text-[11px] leading-none">Help</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              setSettingsSubTab('account');
            }}
            title={workspace?.settings?.ownerName || 'Account'}
            className="mt-1 w-8 h-8 rounded-full bg-[#111827] text-white text-[11px] font-medium flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer"
          >
            {ownerInitials}
          </button>

          {/* Help Cheat Sheet Popover */}
          {helpOpen && (
            <div className="absolute left-[72px] bottom-2 w-72 bg-white border border-[#E5E7EB] rounded-2xl shadow-lg p-4 z-50 text-left">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-xs font-semibold text-[#111827]">
                  WhatsApp Commands
                </span>
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  className="text-[#6B7280] hover:text-[#111827] p-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-[#6B7280] mb-3 leading-relaxed">
                Send these in your WhatsApp &ldquo;Message yourself&rdquo; chat:
              </p>
              <div className="space-y-2 text-[11px]">
                {[
                  { cmd: '/Qone briefing', desc: 'Instant Needs you & mission digest' },
                  { cmd: '/Qone draft <name> <msg>', desc: 'Queue an approval-first reply' },
                  { cmd: '/Qone approve', desc: 'Send latest pending draft' },
                  { cmd: '/Qone reject', desc: 'Discard latest pending draft' },
                  { cmd: '/Qone mission <goal>', desc: 'Create an autonomous follow-up' },
                  { cmd: '/Qone status', desc: 'Check bridge & pending count' },
                ].map((row) => (
                  <div
                    key={row.cmd}
                    className="flex flex-col bg-[#F8F9FA] rounded-lg px-2.5 py-1.5 border border-[#E5E7EB]/60"
                  >
                    <code className="font-mono text-[11px] text-[#111827] font-medium">
                      {row.cmd}
                    </code>
                    <span className="text-[#6B7280]">{row.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* MAIN CONTENT SHELL */}
      <main className="flex-1 min-w-0 w-full h-full flex flex-col bg-white overflow-hidden relative">
        {/* Preview banner when not linked */}
        {!bridge.waLoggedIn && previewWorkspace && activeTab !== 'settings' && (
          <div className="min-h-[36px] px-3 sm:px-4 py-1.5 bg-[#F8F9FA] border-b border-[#E5E7EB] flex items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2 text-[#6B7280] min-w-0">
              <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
              <span className="truncate">Preview mode — WhatsApp is not linked yet.</span>
            </div>
            <button
              type="button"
              onClick={() => setPreviewWorkspace(false)}
              className="text-[#111827] font-medium hover:underline cursor-pointer shrink-0 whitespace-nowrap"
            >
              Link WhatsApp →
            </button>
          </div>
        )}

        {/* PRE-LINK ONBOARDING GATE */}
        {showOnboardingGate ? (
          <div className="flex-1 flex flex-col items-center justify-center bg-[#FAFAFB] px-4 sm:px-6 py-6 sm:py-10 overflow-y-auto">
            <div className="w-full max-w-[420px] bg-white border border-[#E5E7EB] rounded-2xl p-5 sm:p-8 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-center justify-between mb-6">
                <QuantumClawMark size={38} />
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-[#F4F4F6] text-[#6B7280]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      bridge.running ? 'bg-[#10B981]' : 'bg-[#9CA3AF]'
                    }`}
                  />
                  {bridge.running ? 'Bridge ready' : 'Bridge standby'}
                </span>
              </div>

              {onboardingStep === 'phone' ? (
                <form onSubmit={handleContinuePhone}>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#111827]">
                    Add your WhatsApp number
                  </h1>
                  <p className="text-sm text-[#6B7280] mt-1.5 leading-relaxed">
                    Your assistant will live in the &lsquo;Message yourself&rsquo; chat on WhatsApp
                  </p>

                  <div className="mt-6 flex gap-2">
                    <select
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="h-10 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-sm text-[#111827] focus:outline-none focus:border-[#111827]"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="93808 15125"
                      className="flex-1 h-10 px-3 rounded-lg border border-[#E5E7EB] bg-white text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={bridgeBusy}
                    className="mt-4 w-full h-10 rounded-lg bg-[#111827] text-white text-sm font-medium flex items-center justify-center gap-1.5 hover:bg-[#1F2937] transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {bridgeBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <span>Continue</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  <p className="mt-4 text-center text-xs text-[#6B7280]">
                    Start your 7-day free trial. No card required.
                  </p>
                </form>
              ) : (
                <div>
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#111827]">
                    Scan QR with WhatsApp
                  </h1>
                  <p className="text-sm text-[#6B7280] mt-1.5 leading-relaxed">
                    Open WhatsApp â†’ Linked Devices â†’ Link a Device to connect{' '}
                    <span className="text-[#111827] font-medium">
                      +{workspace?.settings?.ownerPhone || `${countryCode.replace('+', '')}${phoneInput}`}
                    </span>
                    .
                  </p>

                  <div className="mt-5 aspect-square w-full max-w-[240px] mx-auto rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] flex items-center justify-center overflow-hidden p-3">
                    {!qrImageError ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/wa-bridge/qr?t=${qrTick}`}
                        alt="WhatsApp Login QR"
                        onError={() => setQrImageError(true)}
                        className="w-full h-full object-contain rounded-lg"
                      />
                    ) : (
                      <div className="text-center px-3">
                        <Loader2 className="w-5 h-5 animate-spin text-[#6B7280] mx-auto mb-2" />
                        <p className="text-xs text-[#6B7280]">
                          Waiting for WhatsApp QR from local worker…
                        </p>
                        <button
                          type="button"
                          onClick={async () => {
                            await callBridge('open');
                            setQrImageError(false);
                            setQrTick(Date.now());
                          }}
                          className="mt-2.5 text-xs font-medium text-[#111827] underline cursor-pointer"
                        >
                          Launch QR session
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={bridgeBusy}
                      onClick={() => {
                        setQrImageError(false);
                        setQrTick(Date.now());
                        fetchBridge();
                      }}
                      className="h-9 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh QR
                    </button>
                    <button
                      type="button"
                      disabled={bridgeBusy}
                      onClick={async () => {
                        await callBridge('reset-session');
                        setQrImageError(false);
                        setQrTick(Date.now());
                        showToast('WhatsApp session reset', 'neutral');
                      }}
                      className="h-9 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Session
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setOnboardingStep('phone')}
                    className="mt-3 w-full text-center text-xs text-[#6B7280] hover:text-[#111827] cursor-pointer"
                  >
                    â† Change phone number
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setPreviewWorkspace(true)}
              className="mt-5 text-xs text-[#6B7280] hover:text-[#111827] transition-colors cursor-pointer"
            >
              Preview workspace anyway â†’
            </button>
          </div>
        ) : null}

        {/* TAB 1: TODAY (SINGLE-PANE MOBILE NAVIGATION + 3-PANE DESKTOP MASTER-DETAIL-ASSISTANT) */}
        {!showOnboardingGate && activeTab === 'today' && (
          <div
            className={`flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden ${
              !androidBridge.isAndroidApp ? 'pb-14 md:pb-0' : ''
            }`}
          >
            {/* Mobile Top Segmented Switcher + Dedicated Voice Mic */}
            {(workspace?.phoneTasks || []).some((t) => t.status === 'pending') && (
              <div className="shrink-0 px-3 pt-2 bg-white">
                <PhoneTasksBanner
                  tasks={workspace?.phoneTasks ?? []}
                  onWorkspaceRefresh={(ws) => {
                    if (ws) setWorkspace(ws);
                    else void fetchWorkspace();
                  }}
                />
              </div>
            )}
            <div className="lg:hidden shrink-0 bg-white border-b border-[#E5E7EB] px-3 py-2 flex items-center gap-2">
              <div className="flex-1 min-w-0 grid grid-cols-3 bg-[#F3F4F6] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setMobileTodayPane('feed')}
                  className={`h-8 px-2 rounded-lg text-xs transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    mobileTodayPane === 'feed'
                      ? 'bg-white text-[#111827] font-semibold shadow-xs'
                      : 'text-[#6B7280] font-medium hover:text-[#111827]'
                  }`}
                >
                  <span className="truncate">Matters</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTodayPane('chat')}
                  className={`h-8 px-2 rounded-lg text-xs transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    mobileTodayPane === 'chat'
                      ? 'bg-white text-[#111827] font-semibold shadow-xs'
                      : 'text-[#6B7280] font-medium hover:text-[#111827]'
                  }`}
                >
                  <span className="truncate">Chat</span>
                  {selectedChat && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTodayPane('assistant')}
                  className={`h-8 px-2 rounded-lg text-xs transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    mobileTodayPane === 'assistant'
                      ? 'bg-white text-[#111827] font-semibold shadow-xs'
                      : 'text-[#6B7280] font-medium hover:text-[#111827]'
                  }`}
                >
                  <span className="truncate">Qone AI</span>
                  {pendingApprovals.length > 0 && (
                    <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#111827] text-emerald-400 text-[10px] font-bold inline-flex items-center justify-center shrink-0">
                      {pendingApprovals.length > 9 ? '9+' : pendingApprovals.length}
                    </span>
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={() => androidBridge.triggerVoiceInput()}
                aria-label="Voice command for Qone AI"
                title="Speak to Qone AI"
                className="h-9 w-9 rounded-xl bg-emerald-500 text-[#111827] hover:bg-emerald-400 active:scale-95 transition-all flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
              </button>
            </div>

            {/* 3-Pane Container */}
            <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
              {/* LEFT PANE (w-full on mobile, 330px on lg+): MATTERS FEED */}
              <section
                className={`${
                  mobileTodayPane === 'feed' ? 'flex' : 'hidden'
                } lg:flex w-full lg:w-[330px] shrink-0 lg:border-r border-[#E5E7EB] bg-white flex-col min-h-0 min-w-0`}
              >
                <div className="px-4 pt-3.5 pb-3 border-b border-[#E5E7EB] space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <h1 className="text-[18px] font-semibold text-[#111827] tracking-[-0.02em]">
                      Today
                    </h1>
                    <button
                      type="button"
                      disabled={extractingMatters}
                      onClick={handleExtractMatters}
                      title="Refresh AI-extracted matters from your WhatsApp chats"
                      className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Sparkles className={`w-3 h-3 ${extractingMatters ? 'animate-spin' : ''}`} />
                      {extractingMatters ? 'Scanning…' : 'Refresh'}
                    </button>
                  </div>

                  {/* Search matters or chats */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={todaySearch}
                      onChange={(e) => setTodaySearch(e.target.value)}
                      placeholder="Search matters or chats"
                      className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F4F4F6] text-sm sm:text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#111827]"
                    />
                  </div>

                  {/* Filter Pills: All | Needs you N | Waiting | Later | Done */}
                  {(() => {
                    const allMatters = workspace?.matters ?? [];
                    const needsYouMattersCount = allMatters.filter(
                      (m) => !m.done && m.bucket === 'needs_you'
                    ).length;
                    return (
                      <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            {
                              id: 'needs_you',
                              label:
                                needsYouMattersCount > 0
                                  ? `Needs you ${needsYouMattersCount}`
                                  : 'Needs you',
                            },
                            { id: 'waiting', label: 'Waiting' },
                            { id: 'later', label: 'Later' },
                            { id: 'done', label: 'Done' },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setTodayFilter(tab.id)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              todayFilter === tab.id
                                ? 'bg-[#111827] text-white'
                                : 'bg-[#F4F4F6] text-[#4B5563] hover:text-[#111827]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Pinned Self-Chat + AI-Extracted Matters */}
                <div className="flex-1 overflow-y-auto divide-y divide-[#F3F4F6] min-w-0">
                  {/* Mobile 1-line Approval Banner */}
                  {pendingApprovals.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMobileTodayPane('assistant')}
                      className="lg:hidden w-full px-4 py-2.5 bg-[#111827] text-white flex items-center justify-between gap-2 text-xs font-medium hover:bg-[#1F2937] transition-colors cursor-pointer text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0 truncate">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                        <span className="truncate">
                          {pendingApprovals.length}{' '}
                          {pendingApprovals.length === 1 ? 'draft' : 'drafts'} awaiting approval
                        </span>
                      </span>
                      <span className="text-emerald-400 font-semibold shrink-0 whitespace-nowrap">
                        → Review
                      </span>
                    </button>
                  )}

                  {/* Pinned Qone Self-Chat */}
                  {(() => {
                    const selfChat = chats.find((c) => c.name.toLowerCase().includes('(you)'));
                    if (!selfChat) return null;
                    const isSelected = selectedChat?.id === selfChat.id;
                    return (
                      <div
                        onClick={() => {
                          setSelectedChatId(selfChat.id);
                          setMobileTodayPane('chat');
                        }}
                        className={`px-4 py-3 cursor-pointer transition-colors flex items-start gap-3 ${
                          isSelected ? 'bg-[#F4F4F6]' : 'hover:bg-[#FAFAFB]'
                        }`}
                      >
                        <QuantumClawMark size={38} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-[#111827] truncate flex items-center gap-1.5">
                              Qone
                              <span className="text-[10px] text-[#9CA3AF]">📌</span>
                            </span>
                            <span className="text-[11px] text-[#9CA3AF] shrink-0">
                              {formatShortTime(selfChat.lastTimestamp)}
                            </span>
                          </div>
                          <p className="text-xs text-[#6B7280] line-clamp-2 mt-0.5">
                            {selfChat.lastMessage || 'Your private WhatsApp executive assistant'}
                          </p>
                        </div>
                      </div>
                    );
                  })()}

                  {/* AI Matters List */}
                  {(() => {
                    const q = todaySearch.trim().toLowerCase();
                    const allMatters = workspace?.matters ?? [];
                    const visibleMatters = allMatters.filter((m) => {
                      if (todayFilter === 'done') {
                        if (!m.done) return false;
                      } else {
                        if (m.done) return false;
                        if (todayFilter !== 'all' && m.bucket !== todayFilter) return false;
                      }
                      if (!q) return true;
                      return (
                        m.title.toLowerCase().includes(q) ||
                        m.summary.toLowerCase().includes(q) ||
                        m.chatName.toLowerCase().includes(q)
                      );
                    });

                    if (allMatters.length === 0) {
                      return (
                        <div className="px-5 py-10 text-center">
                          <Sparkles className="w-6 h-6 text-[#9CA3AF] mx-auto mb-2" />
                          <p className="text-xs font-medium text-[#111827]">No matters scanned yet</p>
                          <p className="text-[11px] text-[#6B7280] mt-1">
                            Click Refresh to let Qone scan your WhatsApp chats and extract only what needs you.
                          </p>
                          <button
                            type="button"
                            disabled={extractingMatters}
                            onClick={handleExtractMatters}
                            className="mt-3 h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3" />
                            Scan Matters Now
                          </button>
                        </div>
                      );
                    }

                    if (visibleMatters.length === 0) {
                      return (
                        <div className="px-5 py-10 text-center text-xs text-[#9CA3AF]">
                          All clear in this view.
                        </div>
                      );
                    }

                    return visibleMatters.map((matter) => {
                      const linkedChat = chats.find((c) => c.id === matter.chatId);
                      const isSelected = selectedChat?.id === matter.chatId;
                      const avatarChat: ClawChat = linkedChat || {
                        id: matter.chatId,
                        name: matter.chatName,
                        phone: '',
                        isGroup: false,
                        permission: 'read_write',
                        triage: matter.bucket,
                        lastMessage: matter.summary,
                        lastDirection: 'inbound',
                        lastTimestamp: matter.updatedAt,
                        avatarUrl: matter.avatarUrl,
                        messages: [],
                      };
                      return (
                        <div
                          key={matter.id}
                          onClick={() => {
                            setSelectedChatId(matter.chatId);
                            setMobileTodayPane('chat');
                          }}
                          className={`group px-4 py-3 cursor-pointer transition-colors flex items-start gap-3 ${
                            isSelected ? 'bg-[#F4F4F6]' : 'hover:bg-[#FAFAFB]'
                          }`}
                        >
                          {renderChatAvatar(avatarChat, 'w-10 h-10 mt-0.5')}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-[13px] font-semibold text-[#111827] truncate">
                                {matter.title}
                              </p>
                              <div className="flex items-center gap-1.5 shrink-0 pt-1">
                                <button
                                  type="button"
                                  title={matter.done ? 'Reopen' : 'Mark done'}
                                  onClick={(e) => handleToggleMatterDone(matter.id, !matter.done, e)}
                                  className="hidden group-hover:flex p-1 rounded-md bg-white border border-[#E5E7EB] text-[#111827] hover:bg-[#111827] hover:text-white cursor-pointer"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                {!matter.done && (
                                  <span
                                    className={`w-2 h-2 rounded-full group-hover:hidden ${
                                      matter.bucket === 'needs_you'
                                        ? 'bg-[#C2410C]'
                                        : matter.bucket === 'waiting'
                                          ? 'bg-amber-500'
                                          : 'bg-[#9CA3AF]'
                                    }`}
                                  />
                                )}
                              </div>
                            </div>
                            <p className="text-xs text-[#6B7280] truncate mt-0.5">{matter.summary}</p>
                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#4B5563] truncate max-w-[155px]">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
                                <span className="truncate">{matter.chatName}</span>
                              </span>
                              <span className="text-[10px] shrink-0 flex items-center gap-1">
                                {matter.dueLabel && (
                                  <span className="font-medium text-amber-700">
                                    {matter.dueLabel} ·
                                  </span>
                                )}
                                <span className="text-[#9CA3AF]">
                                  {formatShortTime(matter.updatedAt)}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </section>

              {/* MIDDLE PANE (flex-1): MESSAGE THREAD + COMPOSER */}
              <section
                className={`${
                  mobileTodayPane === 'chat' ? 'flex' : 'hidden'
                } lg:flex flex-1 w-full min-w-0 bg-white flex-col min-h-0`}
              >
                {selectedChat ? (
                  <>
                    {/* Thread Header */}
                    <div className="px-3 sm:px-5 py-2.5 min-h-[56px] border-b border-[#E5E7EB] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setMobileTodayPane('feed')}
                          aria-label="Back to Matters"
                          className="lg:hidden h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F8F9FA] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        {renderChatAvatar(selectedChat, 'w-8 h-8')}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <h2 className="text-sm font-semibold text-[#111827] truncate">
                              {selectedChat.name}
                            </h2>
                            <span className="hidden sm:inline-flex shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-[#F4F4F6] text-[#6B7280]">
                              {permissionLabel(selectedChat.permission)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#6B7280] truncate">
                            {selectedChat.isGroup
                              ? selectedChat.participants?.length
                                ? selectedChat.participants.slice(0, 6).join(', ')
                                : 'WhatsApp Group'
                              : selectedChat.phone
                                ? `+${selectedChat.phone}`
                                : 'WhatsApp Chat'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <select
                          value={selectedChat.triage}
                          onChange={(e) =>
                            mutateWorkspace(
                              {
                                action: 'set_chat_triage',
                                chatId: selectedChat.id,
                                triage: e.target.value as TriageBucket,
                              },
                              (prev) => ({
                                ...prev,
                                chats: prev.chats.map((c) =>
                                  c.id === selectedChat.id
                                    ? { ...c, triage: e.target.value as TriageBucket }
                                    : c
                                ),
                              })
                            )
                          }
                          className="hidden sm:block h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] focus:outline-none"
                        >
                          <option value="needs_you">Needs you</option>
                          <option value="waiting">Waiting</option>
                          <option value="later">Later</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => handleMarkDone(selectedChat)}
                          title={selectedChat.taskDone ? 'Reopen' : 'Mark done'}
                          aria-label={selectedChat.taskDone ? 'Reopen' : 'Mark done'}
                          className="h-8 px-2 sm:px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center justify-center gap-1 cursor-pointer shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">
                            {selectedChat.taskDone ? 'Reopen' : 'Done'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={bridgeBusy}
                          onClick={() =>
                            callBridge('sync-chat', {
                              id: selectedChat.id,
                              name: selectedChat.name,
                              phone: selectedChat.phone,
                              isGroup: selectedChat.isGroup,
                            })
                          }
                          title="Sync complete message history for this chat"
                          aria-label="Sync full history"
                          className="h-8 px-2 sm:px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#6B7280] hover:text-[#111827] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${bridgeBusy ? 'animate-spin' : ''}`} />
                          <span className="hidden sm:inline">Sync full history</span>
                        </button>
                      </div>
                    </div>

                    {/* Messages */}
                    <div
                      ref={todayThreadRef}
                      className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5 space-y-3 bg-[#FAFAFB] min-w-0"
                    >
                      {selectedChat.messages.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                          No message history loaded for this conversation.
                        </div>
                      ) : (
                        selectedChat.messages.map((m) => {
                          const outbound = m.direction === 'outbound';
                          return (
                            <div
                              key={m.id}
                              className={`flex items-end gap-2 ${outbound ? 'justify-end' : 'justify-start'}`}
                            >
                              {!outbound && (selectedChat.isGroup || m.senderName) && (
                                m.senderAvatarUrl ? (
                                  <img
                                    src={m.senderAvatarUrl}
                                    alt={m.senderName || 'Sender'}
                                    referrerPolicy="no-referrer"
                                    className="w-7 h-7 rounded-full object-cover shrink-0 border border-[#E5E7EB] mb-0.5"
                                  />
                                ) : (
                                  <div className="w-7 h-7 rounded-full bg-[#E5E7EB] text-[#374151] text-[10px] font-semibold flex items-center justify-center shrink-0 mb-0.5">
                                    {getInitials(m.senderName || selectedChat.name)}
                                  </div>
                                )
                              )}
                              <div
                                className={`max-w-[85%] sm:max-w-[72%] min-w-0 rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed break-words ${
                                  outbound
                                    ? 'bg-[#111827] text-white rounded-br-sm'
                                    : 'bg-white border border-[#E5E7EB] text-[#111827] rounded-bl-sm'
                                }`}
                              >
                                {m.isVoiceNote && (
                                  <div
                                    className={`flex items-center gap-1 text-[10px] mb-1 ${
                                      outbound ? 'text-emerald-300' : 'text-[#6B7280]'
                                    }`}
                                  >
                                    <Mic className="w-3 h-3" />
                                    Voice note transcript
                                  </div>
                                )}
                                {!outbound && m.senderName && (
                                  <div className="flex items-center justify-between gap-3 mb-1">
                                    <span className={`text-[11px] font-semibold truncate ${senderNameColor(m.senderName)}`}>
                                      {m.senderName}
                                    </span>
                                    {m.senderPhone && (
                                      <span className="text-[10px] text-[#9CA3AF] shrink-0">
                                        +{m.senderPhone}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {renderMessageMedia(m, outbound)}
                                <p className="whitespace-pre-wrap break-words">
                                  {renderWhatsAppFormattedText(m.body, outbound)}
                                </p>
                                <div
                                  className={`text-[10px] mt-1 text-right ${
                                    outbound ? 'text-white/60' : 'text-[#9CA3AF]'
                                  }`}
                                >
                                  {formatMessageDateTime(m.timestamp)}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Composer */}
                    <div className="p-2.5 sm:p-4 border-t border-[#E5E7EB] bg-white shrink-0">
                      {matchingDraftForSelected && (
                        <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#F4F4F6] text-[11px] text-[#111827]">
                          <span className="flex items-center gap-1.5 min-w-0 truncate">
                            <Sparkles className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                            <span className="truncate">Pre-filled from pending approval draft</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleResolveApproval(matchingDraftForSelected, 'reject')}
                            className="text-[#6B7280] hover:text-[#111827] cursor-pointer shrink-0"
                          >
                            Discard
                          </button>
                        </div>
                      )}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSendReply(selectedChat, replyText, () => setReplyText(''));
                        }}
                        className="flex items-end gap-1.5 sm:gap-2 min-w-0"
                      >
                        <textarea
                          rows={1}
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleSendReply(selectedChat, replyText, () => setReplyText(''));
                            }
                          }}
                          placeholder={`Reply to ${selectedChat.name}…`}
                          className="flex-1 min-w-0 min-h-[40px] max-h-28 resize-none rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2 text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#111827]"
                        />
                        <button
                          type="button"
                          disabled={polishingDraft || !replyText.trim()}
                          onClick={() => handlePolishDraft(replyText, selectedChat, setReplyText)}
                          title="Polish draft with AI"
                          aria-label="Polish draft with AI"
                          className="h-10 px-2.5 sm:px-3 rounded-xl border border-[#E5E7EB] bg-white text-[#111827] text-xs font-medium hover:bg-[#F8F9FA] disabled:opacity-40 flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <Sparkles className={`w-3.5 h-3.5 ${polishingDraft ? 'animate-pulse' : ''}`} />
                          <span className="hidden sm:inline">Polish</span>
                        </button>
                        <button
                          type="submit"
                          disabled={sendingReply || !replyText.trim()}
                          className="h-10 px-3 sm:px-4 rounded-xl bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-40 flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {sendingReply ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span className="sm:hidden">
                            {matchingDraftForSelected ? 'Approve' : 'Send'}
                          </span>
                          <span className="hidden sm:inline">
                            {matchingDraftForSelected ? 'Approve & Send' : 'Send'}
                          </span>
                        </button>
                      </form>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-center px-6 sm:px-8">
                    <div className="w-11 h-11 rounded-2xl bg-[#F4F4F6] flex items-center justify-center mb-3">
                      <Sun className="w-5 h-5 text-[#6B7280]" />
                    </div>
                    <h2 className="text-sm font-semibold text-[#111827]">Your inbox is clear</h2>
                    <p className="text-xs text-[#6B7280] mt-1 max-w-xs">
                      Select a conversation in Matters or ask Qone Assistant to draft messages, check commitments, or start a mission.
                    </p>
                    <button
                      type="button"
                      onClick={() => setMobileTodayPane('feed')}
                      className="lg:hidden mt-4 h-9 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Matters
                    </button>
                  </div>
                )}
              </section>

              {/* RIGHT PANE (w-full on mobile, 340px on lg+): Qone ASSISTANT */}
              <aside
                className={`${
                  mobileTodayPane === 'assistant' ? 'flex' : 'hidden'
                } lg:flex w-full lg:w-[340px] shrink-0 lg:border-l border-[#E5E7EB] bg-[#F8F9FA] flex-col min-h-0 min-w-0`}
              >
                <div className="h-14 px-4 border-b border-[#E5E7EB] bg-white flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
                    <span className="text-[13px] font-semibold text-[#111827] truncate">
                      Qone Assistant
                    </span>
                  </div>
                  <span className="text-[11px] text-[#6B7280] shrink-0">
                    {workspace?.settings?.aiProvider?.toUpperCase() || 'AUTO'}
                  </span>
                </div>

                {/* Collapsible "What needs you" Approval Card — strictly contained above chat thread */}
                <div className="shrink-0 border-b border-[#E5E7EB] bg-white overflow-hidden">
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setApprovalsExpanded((v) => !v)}
                      className="flex-1 flex items-center justify-between text-xs font-medium text-[#111827] hover:text-black cursor-pointer min-w-0"
                    >
                      <span className="flex items-center gap-1.5">
                        {approvalsExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[#6B7280]" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[#6B7280]" />
                        )}
                        What needs you
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          pendingApprovals.length > 0
                            ? 'bg-[#111827] text-white'
                            : 'bg-[#F4F4F6] text-[#6B7280]'
                        }`}
                      >
                        {pendingApprovals.length}
                      </span>
                    </button>
                    {pendingApprovals.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          void mutateWorkspace(
                            { action: 'clear_stale_approvals', mode: 'automation' },
                            undefined,
                            'Cleared old automation drafts'
                          )
                        }
                        title="Dismiss queued automation drafts"
                        className="text-[10px] font-medium px-2 py-0.5 rounded-md border border-[#E5E7EB] text-[#6B7280] hover:text-[#111827] hover:bg-[#F8F9FA] cursor-pointer shrink-0"
                      >
                        Clear auto
                      </button>
                    )}
                  </div>

                  {approvalsExpanded && (
                    <div className="px-3 pb-3 space-y-2.5 max-h-[38vh] overflow-y-auto">
                      {pendingApprovals.length === 0 ? (
                        <p className="text-[11px] text-[#6B7280] px-1 py-1">
                          No pending approvals. Outbound drafts will appear here before sending.
                        </p>
                      ) : (
                        pendingApprovals.map((draft) => (
                          <div
                            key={draft.id}
                            className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#111827] truncate">
                                {draft.targetName}
                              </span>
                              <span className="text-[10px] text-[#6B7280] uppercase shrink-0">
                                {draft.source.replace('_', ' ')}
                              </span>
                            </div>
                            {draft.reason && (
                              <p className="text-[11px] text-[#6B7280] break-words">
                                {draft.reason}
                              </p>
                            )}
                            <p className="text-xs text-[#111827] bg-white border border-[#E5E7EB] rounded-lg p-2 whitespace-pre-wrap break-words">
                              {renderWhatsAppFormattedText(draft.message, false)}
                            </p>
                            <div className="flex items-center gap-1.5 pt-0.5">
                              <button
                                type="button"
                                onClick={() => handleResolveApproval(draft, 'approve')}
                                className="flex-1 h-7 rounded-lg bg-[#111827] text-white text-[11px] font-medium hover:bg-[#1F2937] cursor-pointer"
                              >
                                Approve & Send
                              </button>
                              <button
                                type="button"
                                onClick={() => handleResolveApproval(draft, 'reject')}
                                className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Assistant Thread */}
                <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-2.5">
                  {agentHistory.length === 0 ? (
                    <div className="py-6 text-center px-3">
                      <p className="text-xs font-medium text-[#111827]">Ask Qone</p>
                      <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">
                        Draft a reply for this chat, summarize commitments, or spin up a follow-up mission.
                      </p>
                    </div>
                  ) : (
                    agentHistory.map((item, idx) => (
                      <div
                        key={`${item.time}-${idx}`}
                        className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[90%] min-w-0 rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                            item.role === 'user'
                              ? 'bg-[#111827] text-white'
                              : 'bg-white border border-[#E5E7EB] text-[#111827]'
                          }`}
                        >
                          {renderWhatsAppFormattedText(item.text, item.role === 'user')}
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={assistantEndRef} />
                </div>

                {/* Assistant Input */}
                <form
                  onSubmit={handleAssistantSend}
                  className="p-2.5 sm:p-3 border-t border-[#E5E7EB] bg-white shrink-0"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => androidBridge.triggerVoiceInput()}
                      aria-label="Voice input for Qone Assistant"
                      title="Speak to Qone"
                      className="h-10 w-10 rounded-xl border border-[#E5E7EB] bg-white text-emerald-600 hover:bg-emerald-50 active:scale-95 transition-all flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      value={assistantInput}
                      onChange={(e) => setAssistantInput(e.target.value)}
                      placeholder={
                        selectedChat
                          ? `Ask about ${selectedChat.name}…`
                          : 'Ask Qone anything…'
                      }
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] text-base sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#111827]"
                    />
                    <button
                      type="submit"
                      disabled={assistantBusy || !assistantInput.trim()}
                      aria-label="Send to Qone Assistant"
                      className="h-10 w-10 rounded-xl bg-[#111827] text-white flex items-center justify-center hover:bg-[#1F2937] disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {assistantBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ArrowRight className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </form>
              </aside>
            </div>
          </div>
        )}

        {/* TAB 2: INBOX (SINGLE-PANE MOBILE MASTER-DETAIL + 3-PANE DESKTOP) */}
        {!showOnboardingGate && activeTab === 'inbox' && (
          <div
            className={`flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden ${
              !androidBridge.isAndroidApp ? 'pb-14 md:pb-0' : ''
            }`}
          >
            <div
              className={`${
                mobileInboxPane === 'assistant' ? 'hidden lg:block' : 'block'
              } shrink-0 min-w-0 overflow-x-auto`}
            >
              <InboxPowerBar
                showArchived={showArchivedInbox}
                onToggleArchived={() => setShowArchivedInbox((v) => !v)}
                archivedCount={archivedChatsCount}
                filteredPromosCount={filteredPromosCount}
                selectedChat={selectedInboxChat}
                sendAsAssistant={sendAsAssistant}
                onToggleSendAsAssistant={() => setSendAsAssistant((v) => !v)}
                onIgnoreSelectedChat={handleIgnoreSelectedChat}
                onQuickActionPrompt={(p) => void runQuickAskQone(p)}
              />
            </div>
            <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
              {/* Chat List */}
              <section
                className={`${
                  mobileInboxPane === 'list' ? 'flex' : 'hidden'
                } lg:flex w-full lg:w-[340px] shrink-0 lg:border-r border-[#E5E7EB] bg-white flex-col min-h-0 min-w-0`}
              >
                <div className="p-3.5 sm:p-4 border-b border-[#E5E7EB] space-y-2.5 sm:space-y-3 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <h1 className="text-[15px] font-semibold text-[#111827]">Inbox</h1>
                    <button
                      type="button"
                      disabled={bridgeBusy}
                      onClick={() => callBridge('sync-chats')}
                      className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${bridgeBusy ? 'animate-spin' : ''}`} />
                      Sync
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={inboxQuery}
                      onChange={(e) => setInboxQuery(e.target.value)}
                      placeholder="Search chats…"
                      className="w-full h-9 pl-8 pr-3 rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] text-sm sm:text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#111827]"
                    />
                  </div>

                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'read_write', label: 'Read & write' },
                        { id: 'read_only', label: 'Read only' },
                        { id: 'blocked', label: 'Blocked' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setInboxPermFilter(f.id)}
                        className={`px-2 py-1 rounded-md text-[11px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          inboxPermFilter === f.id
                            ? 'bg-[#111827] text-white font-medium'
                            : 'bg-[#F4F4F6] text-[#6B7280] hover:text-[#111827]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-[#F4F4F6] min-w-0">
                  {filteredInboxChats.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#6B7280]">
                      No WhatsApp chats match your filter.
                    </div>
                  ) : (
                    [...filteredInboxChats]
                      .sort((a, b) => {
                        const aSelf = a.name.toLowerCase().includes('(you)') ? 1 : 0;
                        const bSelf = b.name.toLowerCase().includes('(you)') ? 1 : 0;
                        return bSelf - aSelf;
                      })
                      .map((chat) => {
                        const active = selectedInboxChat?.id === chat.id;
                        const isSelf = chat.name.toLowerCase().includes('(you)');
                        return (
                          <button
                            key={chat.id}
                            type="button"
                            onClick={() => {
                              setInboxChatId(chat.id);
                              setMobileInboxPane('thread');
                            }}
                            className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                              active ? 'bg-[#F4F4F6]' : 'hover:bg-[#F8F9FA]'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              {renderChatAvatar(chat, 'w-9 h-9 mt-0.5')}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[13px] font-medium text-[#111827] truncate flex items-center gap-1.5">
                                    {isSelf && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#111827] text-white font-medium shrink-0">
                                        Pinned
                                      </span>
                                    )}
                                    <span className="truncate">{chat.name}</span>
                                  </span>
                                  <span className="text-[11px] text-[#9CA3AF] shrink-0">
                                    {formatShortTime(chat.lastTimestamp)}
                                  </span>
                                </div>
                                <p className="text-xs text-[#6B7280] truncate mt-0.5">
                                  {chat.lastMessage || 'No messages'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 mt-2">
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E5E7EB] text-[#111827] font-medium">
                                {triageLabel(chat.triage)}
                              </span>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full ${
                                  chat.permission === 'blocked'
                                    ? 'bg-red-50 text-[#DC2626]'
                                    : 'bg-[#F4F4F6] text-[#6B7280]'
                                }`}
                              >
                                {permissionLabel(chat.permission)}
                              </span>
                            </div>
                          </button>
                        );
                      })
                  )}
                </div>
              </section>

              {/* Thread View */}
              <section
                className={`${
                  mobileInboxPane === 'thread' ? 'flex' : 'hidden'
                } lg:flex flex-1 w-full min-w-0 bg-white flex-col min-h-0`}
              >
                {selectedInboxChat ? (
                  <>
                    <div className="px-3 sm:px-6 py-2.5 min-h-[56px] border-b border-[#E5E7EB] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setMobileInboxPane('list')}
                          aria-label="Back to Inbox"
                          className="lg:hidden h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F8F9FA] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        {renderChatAvatar(selectedInboxChat, 'w-8 h-8')}
                        <div className="min-w-0 flex-1">
                          <h2 className="text-sm font-semibold text-[#111827] truncate">
                            {selectedInboxChat.name}
                          </h2>
                          <p className="text-[11px] text-[#6B7280] truncate">
                            {selectedInboxChat.isGroup
                              ? selectedInboxChat.participants?.length
                                ? selectedInboxChat.participants.slice(0, 6).join(', ')
                                : 'WhatsApp Group'
                              : selectedInboxChat.phone
                                ? `+${selectedInboxChat.phone}`
                                : 'WhatsApp chat'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <select
                          value={selectedInboxChat.permission}
                          onChange={(e) =>
                            mutateWorkspace(
                              {
                                action: 'set_chat_permission',
                                chatId: selectedInboxChat.id,
                                permission: e.target.value as ChatPermission,
                              },
                              (prev) => ({
                                ...prev,
                                chats: prev.chats.map((c) =>
                                  c.id === selectedInboxChat.id
                                    ? { ...c, permission: e.target.value as ChatPermission }
                                    : c
                                ),
                              }),
                              'Chat permission updated'
                            )
                          }
                          className="hidden sm:block h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
                        >
                          <option value="read_write">Read & write</option>
                          <option value="read_only">Read only</option>
                          <option value="blocked">Blocked</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setMobileInboxPane('assistant')}
                          className="lg:hidden h-8 px-2.5 rounded-lg bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Ask Qone</span>
                        </button>
                      </div>
                    </div>

                    <div
                      ref={inboxThreadRef}
                      className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5 space-y-3 bg-[#FAFAFB] min-w-0"
                    >
                      {selectedInboxChat.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`flex items-end gap-2 ${m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}
                        >
                          {m.direction !== 'outbound' && (selectedInboxChat.isGroup || m.senderName) && (
                            m.senderAvatarUrl ? (
                              <img
                                src={m.senderAvatarUrl}
                                alt={m.senderName || 'Sender'}
                                referrerPolicy="no-referrer"
                                className="w-7 h-7 rounded-full object-cover shrink-0 border border-[#E5E7EB] mb-0.5"
                              />
                            ) : (
                              <div className="w-7 h-7 rounded-full bg-[#E5E7EB] text-[#374151] text-[10px] font-semibold flex items-center justify-center shrink-0 mb-0.5">
                                {getInitials(m.senderName || selectedInboxChat.name)}
                              </div>
                            )
                          )}
                          <div
                            className={`max-w-[85%] sm:max-w-[70%] min-w-0 rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed break-words ${
                              m.direction === 'outbound'
                                ? 'bg-[#111827] text-white'
                                : 'bg-white border border-[#E5E7EB] text-[#111827]'
                            }`}
                          >
                            {m.direction !== 'outbound' && m.senderName && (
                              <div className="flex items-center justify-between gap-3 mb-1">
                                <span className={`text-[11px] font-semibold truncate ${senderNameColor(m.senderName)}`}>
                                  {m.senderName}
                                </span>
                                {m.senderPhone && (
                                  <span className="text-[10px] text-[#9CA3AF] shrink-0">
                                    +{m.senderPhone}
                                  </span>
                                )}
                              </div>
                            )}
                            {renderMessageMedia(m, m.direction === 'outbound')}
                            <p className="whitespace-pre-wrap break-words">
                              {renderWhatsAppFormattedText(m.body, m.direction === 'outbound')}
                            </p>
                            <div
                              className={`text-[10px] mt-1 text-right ${
                                m.direction === 'outbound' ? 'text-white/60' : 'text-[#9CA3AF]'
                              }`}
                            >
                              {formatMessageDateTime(m.timestamp)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSendReply(selectedInboxChat, inboxReply, () => setInboxReply(''));
                      }}
                      className="p-2.5 sm:p-4 border-t border-[#E5E7EB] bg-white flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0"
                    >
                      <input
                        type="text"
                        value={inboxReply}
                        onChange={(e) => setInboxReply(e.target.value)}
                        placeholder={`Message ${selectedInboxChat.name}…`}
                        className="flex-1 min-w-0 h-10 px-3 sm:px-3.5 rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] text-base sm:text-sm focus:bg-white focus:outline-none focus:border-[#111827]"
                      />
                      <button
                        type="button"
                        disabled={polishingDraft || !inboxReply.trim()}
                        onClick={() => handlePolishDraft(inboxReply, selectedInboxChat, setInboxReply)}
                        title="Polish draft with AI"
                        aria-label="Polish draft with AI"
                        className="h-10 px-2.5 sm:px-3 rounded-xl border border-[#E5E7EB] bg-white text-[#111827] text-xs font-medium hover:bg-[#F8F9FA] disabled:opacity-40 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Sparkles className={`w-3.5 h-3.5 ${polishingDraft ? 'animate-pulse' : ''}`} />
                        <span className="hidden sm:inline">Polish</span>
                      </button>
                      <button
                        type="submit"
                        disabled={sendingReply || !inboxReply.trim()}
                        className="h-10 px-3 sm:px-4 rounded-xl bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-40 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send</span>
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 text-xs text-[#6B7280] px-6 text-center">
                    <span>Select a chat from the inbox to inspect its thread.</span>
                    <button
                      type="button"
                      onClick={() => setMobileInboxPane('list')}
                      className="lg:hidden h-9 px-4 rounded-xl bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Inbox
                    </button>
                  </div>
                )}
              </section>

              {/* Right Pane in Inbox: OPEN MATTERS + Contextual Qone Assistant */}
              <aside
                className={`${
                  mobileInboxPane === 'assistant' ? 'flex' : 'hidden'
                } lg:flex w-full lg:w-[340px] shrink-0 lg:border-l border-[#E5E7EB] bg-white flex-col min-h-0 min-w-0`}
              >
                <div className="h-14 px-3 sm:px-4 border-b border-[#E5E7EB] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMobileInboxPane('thread')}
                      className="lg:hidden h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Back to Chat</span>
                    </button>
                    <span className="hidden lg:inline-block w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
                    <span className="text-xs font-semibold text-[#111827] truncate">
                      Qone Assistant
                    </span>
                  </div>
                  <span className="text-[10px] uppercase tracking-wider text-[#6B7280] shrink-0">
                    {selectedInboxChat ? 'Chat-scoped' : 'Ready'}
                  </span>
                </div>

                {/* OPEN MATTERS */}
                <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#FAFAFB] shrink-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280] mb-2">
                    Open Matters
                  </p>
                  {selectedInboxChat ? (
                    <div className="p-2.5 rounded-xl bg-white border border-[#E5E7EB]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            selectedInboxChat.triage === 'needs_you'
                              ? 'bg-rose-500'
                              : selectedInboxChat.triage === 'waiting'
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                          }`}
                        />
                        <span className="text-xs font-medium text-[#111827] truncate">
                          {triageLabel(selectedInboxChat.triage)} · {selectedInboxChat.name}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B7280] mt-1 line-clamp-2 break-words">
                        {selectedInboxChat.commitmentNote ||
                          selectedInboxChat.lastMessage ||
                          'No open commitments detected.'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#9CA3AF]">Select a chat to view open matters.</p>
                  )}
                </div>

                {/* Assistant Thread */}
                <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3">
                  {agentHistory.length === 0 ? (
                    <div className="py-10 text-center px-3">
                      <p className="text-xs font-medium text-[#111827]">
                        Tell Qone what to do about this chat, or ask anything.
                      </p>
                      <p className="text-[11px] text-[#6B7280] mt-1">
                        Summarize history, draft a reply, check Gmail/Sheets, or search across all 342 chats.
                      </p>
                    </div>
                  ) : (
                    agentHistory.slice(-14).map((item, idx) => (
                      <div
                        key={`${item.time}-${idx}`}
                        className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[90%] min-w-0 rounded-2xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                            item.role === 'user'
                              ? 'bg-[#111827] text-white'
                              : 'bg-[#F4F4F6] text-[#111827]'
                          }`}
                        >
                          {renderWhatsAppFormattedText(item.text, item.role === 'user')}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    if (selectedInboxChat) {
                      setSelectedChatId(selectedInboxChat.id);
                    }
                    handleAssistantSend(e);
                  }}
                  className="p-2.5 sm:p-3 border-t border-[#E5E7EB] flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0"
                >
                  <button
                    type="button"
                    onClick={() => androidBridge.triggerVoiceInput()}
                    aria-label="Voice input for Qone Assistant"
                    title="Speak to Qone"
                    className="h-10 w-10 rounded-xl border border-[#E5E7EB] bg-white text-emerald-600 hover:bg-emerald-50 active:scale-95 transition-all flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={assistantInput}
                    onChange={(e) => setAssistantInput(e.target.value)}
                    placeholder="Tell Qone what to do…"
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] text-base sm:text-sm focus:bg-white focus:outline-none focus:border-[#111827]"
                  />
                  <button
                    type="submit"
                    disabled={assistantBusy || !assistantInput.trim()}
                    aria-label="Send to Qone Assistant"
                    className="h-10 w-10 rounded-xl bg-[#111827] text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {assistantBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowRight className="w-4 h-4" />
                    )}
                  </button>
                </form>
              </aside>
            </div>
          </div>
        )}

        {/* TAB 3: WORK (MISSIONS + AUTOMATIONS + BRIEFINGS) */}
        {!showOnboardingGate && activeTab === 'work' && (
          <div className="flex-1 overflow-y-auto bg-white min-w-0">
            <div className="max-w-4xl mx-auto px-4 sm:px-8 py-5 sm:py-8 pb-24 md:pb-8 space-y-8 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#111827]">Work</h1>
                  <p className="text-sm text-[#6B7280] mt-0.5">
                    Cross-day commitments, Watch-and-Act rules, Calendar slots, autonomous missions, and briefings.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAutomationModalOpen(true)}
                    className="h-9 px-3.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Automation
                  </button>
                  <button
                    type="button"
                    onClick={() => setMissionModalOpen(true)}
                    className="h-9 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Mission
                  </button>
                </div>
              </div>

              {/* Queued Native Phone Deep-Link Tasks (RedBus, Swiggy, Zomato, Uber, etc.) */}
              <PhoneTasksBanner
                tasks={workspace?.phoneTasks ?? []}
                onWorkspaceRefresh={(ws) => {
                  if (ws) setWorkspace(ws);
                  else void fetchWorkspace();
                }}
              />

              {/* Qone Executive Intelligence Hub: Focus Shield, Deal Radar, Commute Audio, Negotiator, UPI Ledger, Dossier & Super-Apps */}
              <ExecutiveIntelligenceHub
                workspace={workspace}
                onWorkspaceRefresh={(ws) => {
                  if (ws) setWorkspace(ws);
                  else void fetchWorkspace();
                }}
                onQuickAskQone={(p) => void runQuickAskQone(p)}
              />

              {/* Persistent Cross-Day Commitments & Proactive Secret Security Alerts */}
              <CommitmentsAndSecurityPanel
                matters={workspace?.matters ?? []}
                onWorkspaceRefresh={(ws) => {
                  if (ws) setWorkspace(ws);
                  else void fetchWorkspace();
                }}
                onQuickAskQone={(p) => void runQuickAskQone(p)}
              />

              {/* Real-Time Watch-and-Act Rules, Approval-First Status Drafter & Calendar Free Slots */}
              <WatchRulesAndAutomationsPanel
                watchRules={workspace?.watchRules ?? []}
                googleConnected={Boolean(workspace?.settings?.googleOAuth?.accessToken)}
                onWorkspaceRefresh={(ws) => {
                  if (ws) setWorkspace(ws);
                  else void fetchWorkspace();
                }}
                onQuickAskQone={(p) => void runQuickAskQone(p)}
              />

              {/* Group 1: Needs you */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Needs you
                  </h2>
                  <span className="text-xs text-[#9CA3AF]">
                    {workGroups.needsYouMissions.length}
                  </span>
                </div>
                {workGroups.needsYouMissions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    No missions currently escalated or waiting for your input.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {workGroups.needsYouMissions.map((m) => (
                      <MissionCard
                        key={m.id}
                        mission={m}
                        onTogglePause={() =>
                          mutateWorkspace({
                            action: 'update_mission',
                            id: m.id,
                            status: m.status === 'paused' ? 'active' : 'paused',
                          })
                        }
                        onRunNow={async () => {
                          showToast(`Running ${m.title}…`, 'neutral');
                          await fetch('/api/agent', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              prompt: `Execute check-in for mission "${m.title}" targeting ${m.targetName} (${m.targetPhone}): ${m.goal}`,
                              source: 'mission',
                            }),
                          });
                          await fetchWorkspace();
                          showToast(`Checked mission ${m.title}`, 'success');
                        }}
                        onDelete={() =>
                          mutateWorkspace({ action: 'delete_mission', id: m.id }, undefined, 'Mission deleted')
                        }
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Group 2: In progress */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    In progress
                  </h2>
                  <span className="text-xs text-[#9CA3AF]">
                    {workGroups.inProgressMissions.length + workGroups.activeCustomAutos.length}
                  </span>
                </div>
                {workGroups.inProgressMissions.length === 0 &&
                workGroups.activeCustomAutos.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    No active missions or custom automations running right now.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {workGroups.inProgressMissions.map((m) => (
                      <MissionCard
                        key={m.id}
                        mission={m}
                        onTogglePause={() =>
                          mutateWorkspace({ action: 'update_mission', id: m.id, status: 'paused' })
                        }
                        onRunNow={async () => {
                          showToast(`Running ${m.title}…`, 'neutral');
                          await fetch('/api/agent', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              prompt: `Execute check-in for mission "${m.title}" targeting ${m.targetName} (${m.targetPhone}): ${m.goal}`,
                              source: 'mission',
                            }),
                          });
                          await fetchWorkspace();
                          showToast(`Executed ${m.title}`, 'success');
                        }}
                        onDelete={() =>
                          mutateWorkspace({ action: 'delete_mission', id: m.id }, undefined, 'Mission deleted')
                        }
                      />
                    ))}
                    {workGroups.activeCustomAutos.map((a) => (
                      <AutomationCard
                        key={a.id}
                        automation={a}
                        onToggle={() =>
                          mutateWorkspace({ action: 'toggle_automation', id: a.id })
                        }
                        onRunNow={async () => {
                          await callBridge('run-briefing-now');
                          showToast(`Triggered ${a.name}`, 'success');
                        }}
                        onDelete={() =>
                          mutateWorkspace(
                            { action: 'delete_automation', id: a.id },
                            undefined,
                            'Automation deleted'
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Group 3: Your briefings */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Your briefings
                  </h2>
                  <span className="text-xs text-[#9CA3AF]">{workGroups.briefings.length}</span>
                </div>
                {workGroups.briefings.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    No active briefings scheduled.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {workGroups.briefings.map((a) => (
                      <AutomationCard
                        key={a.id}
                        automation={a}
                        onToggle={() =>
                          mutateWorkspace({ action: 'toggle_automation', id: a.id })
                        }
                        onRunNow={async () => {
                          await callBridge('run-briefing-now');
                          showToast(`Sent ${a.name}`, 'success');
                        }}
                        onDelete={() =>
                          mutateWorkspace(
                            { action: 'delete_automation', id: a.id },
                            undefined,
                            'Briefing deleted'
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Group 4: Paused */}
              <section className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Paused
                  </h2>
                  <span className="text-xs text-[#9CA3AF]">
                    {workGroups.pausedMissions.length + workGroups.pausedAutos.length}
                  </span>
                </div>
                {workGroups.pausedMissions.length === 0 && workGroups.pausedAutos.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    Nothing paused.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {workGroups.pausedMissions.map((m) => (
                      <MissionCard
                        key={m.id}
                        mission={m}
                        onTogglePause={() =>
                          mutateWorkspace({ action: 'update_mission', id: m.id, status: 'active' })
                        }
                        onRunNow={async () => {
                          await mutateWorkspace({
                            action: 'update_mission',
                            id: m.id,
                            status: 'active',
                          });
                          showToast(`Resumed ${m.title}`, 'success');
                        }}
                        onDelete={() =>
                          mutateWorkspace({ action: 'delete_mission', id: m.id }, undefined, 'Mission deleted')
                        }
                      />
                    ))}
                    {workGroups.pausedAutos.map((a) => (
                      <AutomationCard
                        key={a.id}
                        automation={a}
                        onToggle={() =>
                          mutateWorkspace({ action: 'toggle_automation', id: a.id })
                        }
                        onRunNow={async () => {
                          await callBridge('run-briefing-now');
                          showToast(`Triggered ${a.name}`, 'success');
                        }}
                        onDelete={() =>
                          mutateWorkspace(
                            { action: 'delete_automation', id: a.id },
                            undefined,
                            'Automation deleted'
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Group 5: Watch-and-Act Event Rules */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                      Watch-and-Act Rules
                    </h2>
                    <span className="text-xs text-[#9CA3AF]">{(workspace?.watchRules || []).length}</span>
                  </div>
                  <span className="text-[11px] text-[#9CA3AF]">
                    Text Qone: &quot;When an invoice PDF arrives, save to wiki&quot;
                  </span>
                </div>
                {(workspace?.watchRules || []).length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    No event-driven Watch-and-Act rules yet. Create one right from WhatsApp.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(workspace?.watchRules || []).map((r) => (
                      <div
                        key={r.id}
                        className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#111827] truncate">{r.name}</div>
                          <div className="text-xs text-[#6B7280] mt-0.5">
                            Trigger: <span className="font-medium">{r.triggerType}</span> ({r.matchValue || 'any'}) → Action:{' '}
                            <span className="font-medium">{r.actionType.replace('_', ' ')}</span>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#F4F4F6] px-2.5 py-1 text-[11px] font-medium text-[#374151]">
                          {r.triggerCount || 0} hits
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Group 6: Upcoming Reminders & Scheduled Messages */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                      Reminders &amp; Scheduled Sends
                    </h2>
                    <span className="text-xs text-[#9CA3AF]">
                      {(workspace?.reminders || []).filter((r) => r.status === 'scheduled').length}
                    </span>
                  </div>
                  <span className="text-[11px] text-[#9CA3AF]">
                    Text Qone: &quot;Remind me at 6 PM to call Pavana&quot;
                  </span>
                </div>
                {(workspace?.reminders || []).filter((r) => r.status === 'scheduled').length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    No upcoming reminders or scheduled WhatsApp messages.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(workspace?.reminders || [])
                      .filter((r) => r.status === 'scheduled')
                      .map((rem) => (
                        <div
                          key={rem.id}
                          className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#111827]">
                              {rem.kind === 'scheduled_whatsapp'
                                ? `Scheduled WhatsApp → ${rem.targetName || rem.targetPhone}`
                                : 'Self Reminder'}
                              {rem.repeatMinutes ? ` · Every ${rem.repeatMinutes}m` : ''}
                            </div>
                            <div className="text-xs text-[#4B5563] mt-0.5 truncate">{rem.message}</div>
                          </div>
                          <span className="shrink-0 rounded-full bg-emerald-50 text-emerald-700 px-2.5 py-1 text-[11px] font-medium">
                            {rem.dueLabelIst}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </section>

              {/* Qone Flow Live Audio/Call Capture, Team Directory & External n8n Workflows */}
              <QoneFlowPanel
                workspace={workspace}
                onRefresh={fetchWorkspace}
                onMutate={async (payload, toastMsg) => {
                  await mutateWorkspace(payload, undefined, toastMsg);
                  await fetchWorkspace();
                }}
                onToast={showToast}
              />

              {/* Group 7: Sales AI Stack — Meeting & Call Context Vault */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                      Meeting &amp; Call Context Vault
                    </h2>
                    <span className="text-xs text-[#9CA3AF]">{(workspace?.meetingContexts || []).length}</span>
                  </div>
                  <span className="text-[11px] text-[#9CA3AF]">
                    Text Qone: &quot;meeting notes: ...&quot; → &quot;build proposal for ...&quot;
                  </span>
                </div>
                {(workspace?.meetingContexts || []).length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                    No meeting/call contexts logged yet. Drop meeting notes or voice dumps into Qone on WhatsApp to auto-extract commitments &amp; proposals.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {(workspace?.meetingContexts || []).slice(0, 8).map((ctx) => (
                      <div key={ctx.id} className="rounded-xl border border-[#E5E7EB] bg-white p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-sm font-semibold text-[#111827]">
                            {ctx.title}
                            {ctx.clientName ? ` · ${ctx.clientName}` : ''}
                          </div>
                          <span className="rounded-full bg-[#F4F4F6] px-2 py-0.5 text-[10px] font-medium uppercase text-[#4B5563]">
                            {ctx.source.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-xs text-[#4B5563] leading-relaxed">{ctx.summary}</p>
                        {ctx.commitments && ctx.commitments.length > 0 && (
                          <div className="pt-1 border-t border-[#F3F4F6] space-y-1">
                            {ctx.commitments.map((cm, idx) => (
                              <div key={idx} className="text-[11px] text-[#374151] flex items-center justify-between">
                                <span>
                                  <strong>{cm.owner}:</strong> {cm.task}
                                </span>
                                <span className="text-[#9CA3AF]">
                                  {cm.delegated ? 'Delegated ✓' : cm.deadline || 'TBD'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {/* TAB 4: APPS */}
        {!showOnboardingGate && activeTab === 'apps' && (
          <div className="flex-1 overflow-y-auto bg-white min-w-0">
            <div className="max-w-5xl mx-auto px-4 py-5 sm:px-8 sm:py-8 pb-20 md:pb-8 space-y-6 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#111827]">Apps</h1>
                  <p className="text-sm text-[#6B7280] mt-0.5">
                    Connect Google Workspace, CRM tools, or custom MCP servers for your assistant.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomAppOpen((v) => !v)}
                  className="h-9 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add a custom app
                </button>
              </div>

              {customAppOpen && (
                <form
                  onSubmit={handleAddCustomApp}
                  className="rounded-2xl border border-[#E5E7EB] bg-[#F8F9FA] p-5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-[#111827]">Add a custom MCP app</h2>
                    <button
                      type="button"
                      onClick={() => setCustomAppOpen(false)}
                      className="text-[#6B7280] hover:text-[#111827] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={customAppForm.name}
                      onChange={(e) => setCustomAppForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="App name (e.g. Linear MCP)"
                      className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
                      required
                    />
                    <input
                      type="url"
                      value={customAppForm.endpointUrl}
                      onChange={(e) =>
                        setCustomAppForm((p) => ({ ...p, endpointUrl: e.target.value }))
                      }
                      placeholder="https://mcp.example.com/sse"
                      className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
                      required
                    />
                  </div>
                  <input
                    type="text"
                    value={customAppForm.description}
                    onChange={(e) =>
                      setCustomAppForm((p) => ({ ...p, description: e.target.value }))
                    }
                    placeholder="What should Qone use this app for?"
                    className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCustomAppOpen(false)}
                      className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#6B7280] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
                    >
                      Connect app
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {connectedApps.map((app) => (
                  <div
                    key={app.id}
                    className="rounded-2xl border border-[#E5E7EB] bg-white p-5 flex flex-col justify-between gap-4 hover:border-[#D1D5DB] transition-colors"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="w-9 h-9 rounded-xl bg-[#F4F4F6] flex items-center justify-center shrink-0">
                          {renderAppIcon(app)}
                        </div>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#F4F4F6] text-[#6B7280]">
                          {app.category}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-[#111827] mt-3">{app.name}</h3>
                      <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                        {app.description}
                      </p>
                      {app.endpointUrl && (
                        <p className="text-[11px] font-mono text-[#6B7280] mt-2 break-all">
                          {app.endpointUrl}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-[#F4F4F6]">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#6B7280]">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            app.connected ? 'bg-[#10B981]' : 'bg-[#D1D5DB]'
                          }`}
                        />
                        {app.connected ? 'Connected' : 'Not connected'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {app.category === 'Custom MCP' && (
                          <button
                            type="button"
                            onClick={() =>
                              mutateWorkspace(
                                { action: 'delete_app', id: app.id },
                                (prev) => ({
                                  ...prev,
                                  connectedApps: (prev.connectedApps ?? []).filter(
                                    (a) => a.id !== app.id
                                  ),
                                }),
                                `Removed ${app.name}`
                              )
                            }
                            className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#DC2626] flex items-center justify-center cursor-pointer"
                            title="Remove custom app"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleApp(app)}
                          className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            app.connected
                              ? 'border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F8F9FA]'
                              : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                          }`}
                        >
                          {app.connected ? 'Disconnect' : 'Connect'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: MCP */}
        {!showOnboardingGate && activeTab === 'mcp' && (
          <div className="flex-1 overflow-y-auto bg-white min-w-0">
            <div className="max-w-4xl mx-auto px-4 py-5 sm:px-8 sm:py-8 pb-20 md:pb-8 space-y-6 min-w-0">
              <div>
                <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#111827]">MCP</h1>
                <p className="text-sm text-[#6B7280] mt-0.5">
                  Connect ChatGPT, Claude, Cursor, or Codex directly to your Qone workspace.
                </p>
              </div>

              {/* Endpoint Box */}
              <div className="rounded-2xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">
                    Qone MCP Endpoint
                  </span>
                  <div className="mt-1 flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-[#111827] text-white shrink-0">
                      POST
                    </span>
                    <code className="text-xs font-mono text-[#111827] break-all">
                      {mcpEndpointUrl}
                    </code>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(mcpEndpointUrl, 'mcp-endpoint', 'Copied MCP endpoint')}
                  className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F4F4F6] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedId === 'mcp-endpoint' ? (
                    <Check className="w-3.5 h-3.5 text-[#10B981]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copy URL
                </button>
              </div>

              {/* Generate Client Grant */}
              <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 space-y-4">
                <h2 className="text-sm font-semibold text-[#111827]">Generate new client grant</h2>
                <div className="flex flex-wrap gap-1.5">
                  {['ChatGPT', 'Claude', 'Cursor', 'Codex'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMcpClientName(preset)}
                      className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        mcpClientName === preset
                          ? 'bg-[#111827] text-white'
                          : 'bg-[#F4F4F6] text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#6B7280] mb-1">
                      Client name
                    </label>
                    <input
                      type="text"
                      value={mcpClientName}
                      onChange={(e) => setMcpClientName(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#6B7280] mb-1">
                      Permission scope
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMcpScope('read_only')}
                        className={`h-9 rounded-lg border text-xs font-medium cursor-pointer ${
                          mcpScope === 'read_only'
                            ? 'border-[#111827] bg-[#111827] text-white'
                            : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                        }`}
                      >
                        Read only
                      </button>
                      <button
                        type="button"
                        onClick={() => setMcpScope('read_write')}
                        className={`h-9 rounded-lg border text-xs font-medium cursor-pointer ${
                          mcpScope === 'read_write'
                            ? 'border-[#111827] bg-[#111827] text-white'
                            : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                        }`}
                      >
                        Read & write
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleGenerateMcpGrant}
                    className="h-9 px-4 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    Generate grant
                  </button>
                </div>
              </div>

              {/* Active Grants Table */}
              <div className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[#111827]">Active client grants</h2>
                  <span className="text-xs text-[#6B7280]">{mcpClients.length} active</span>
                </div>
                {mcpClients.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#6B7280]">
                    No MCP client tokens generated yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8F9FA] text-[#6B7280] border-b border-[#E5E7EB]">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Client</th>
                          <th className="px-4 py-2.5 font-medium">Scope</th>
                          <th className="px-4 py-2.5 font-medium">Token</th>
                          <th className="px-4 py-2.5 font-medium">Created</th>
                          <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F4F4F6]">
                        {mcpClients.map((g) => (
                          <tr key={g.id} className="hover:bg-[#FAFAFB]">
                            <td className="px-5 py-3 font-medium text-[#111827]">
                              {g.clientName}
                            </td>
                            <td className="px-4 py-3">
                              <span className="px-2 py-0.5 rounded-full bg-[#F4F4F6] text-[#111827] text-[11px]">
                                {g.scope === 'read_write' ? 'Read & write' : 'Read only'}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono text-[#6B7280]">
                              {g.token.slice(0, 10)}••••••
                            </td>
                            <td className="px-4 py-3 text-[#6B7280]">
                              {formatDateLabel(g.createdAt)}
                            </td>
                            <td className="px-5 py-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => copyText(g.token, g.id, 'Copied MCP token')}
                                  className="h-7 px-2.5 rounded-md border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#111827] hover:bg-[#F8F9FA] cursor-pointer"
                                >
                                  {copiedId === g.id ? 'Copied' : 'Copy Token'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRevokeMcpGrant(g.id)}
                                  className="h-7 px-2.5 rounded-md border border-red-200 bg-white text-[11px] font-medium text-[#DC2626] hover:bg-red-50 cursor-pointer"
                                >
                                  Revoke
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: SETTINGS (MOBILE HORIZONTAL PILL BAR + DESKTOP 250px SIDEBAR) */}
        {activeTab === 'settings' && (
          <div className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0 overflow-hidden">
            {/* Mobile Horizontal Pill Bar */}
            <div className="lg:hidden shrink-0 bg-white border-b border-[#E5E7EB] px-3 py-2.5 space-y-2">
              <h1 className="font-serif-heading text-[20px] leading-tight font-normal text-[#111827] px-1">
                Settings
              </h1>
              <nav className="overflow-x-auto flex items-center gap-1.5 pb-0.5">
                {settingsNav.map((item) => {
                  const active = settingsSubTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSettingsSubTab(item.id)}
                      className={`px-3 py-1.5 rounded-full text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#111827] text-white font-medium'
                          : 'bg-[#F4F4F6] text-[#4B5563] hover:text-[#111827]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Desktop 250px Secondary Sidebar */}
            <aside className="hidden lg:flex w-[250px] shrink-0 border-r border-[#E5E7EB] bg-white p-5 flex-col">
              <h1 className="font-serif-heading text-[24px] font-normal text-[#111827] mb-5 px-2">
                Settings
              </h1>
              <nav className="space-y-1">
                {settingsNav.map((item) => {
                  const active = settingsSubTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSettingsSubTab(item.id)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-[13px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#F4F4F6] text-[#111827] font-medium'
                          : 'text-[#6B7280] hover:bg-[#F8F9FA] hover:text-[#111827]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </aside>

            {/* Settings Content */}
            <div className="flex-1 overflow-y-auto bg-white px-4 py-5 sm:px-8 sm:py-8 lg:px-10 pb-20 md:pb-8 min-w-0">
              <div className="max-w-2xl space-y-8 min-w-0">
                {/* 1. PERSONALIZATION */}
                {settingsSubTab === 'usage' && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-lg font-semibold text-[#111827]">AI Usage &amp; Activity</h2>
                      <p className="text-xs text-[#6B7280] mt-1">
                        Live daily turn quota, feature breakdown, and 7-day trend for your Qone workspace.
                      </p>
                    </div>

                    {(() => {
                      const u = workspace?.usage || {
                        dateIst: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
                        turnsToday: 0,
                        dailyLimit: 500,
                        byFeature: {},
                        last7Days: [],
                      };
                      const pct = Math.min(100, Math.round((u.turnsToday / Math.max(1, u.dailyLimit)) * 100));
                      const featureEntries = Object.entries(u.byFeature || {});
                      const days = [...(u.last7Days || []), { dateIst: u.dateIst, turns: u.turnsToday }].slice(-7);
                      const maxTurns = Math.max(10, ...days.map((d) => d.turns));

                      return (
                        <div className="space-y-5">
                          <div className="rounded-xl border border-[#E5E7EB] p-5 space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-[#6B7280]">Daily AI Quota ({u.dateIst} IST)</span>
                              <span className="text-sm font-semibold text-[#111827]">
                                {u.turnsToday} / {u.dailyLimit} turns ({pct}%)
                              </span>
                            </div>
                            <div className="h-2.5 w-full rounded-full bg-[#F3F4F6] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all"
                                style={{ width: `${Math.max(pct, u.turnsToday > 0 ? 3 : 0)}%` }}
                              />
                            </div>
                          </div>

                          <div className="rounded-xl border border-[#E5E7EB] p-5 space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                              Last 7 Days
                            </div>
                            <div className="flex items-end gap-3 h-28 pt-2">
                              {days.map((d) => (
                                <div key={d.dateIst} className="flex-1 flex flex-col items-center gap-1.5">
                                  <span className="text-[10px] font-medium text-[#6B7280]">{d.turns}</span>
                                  <div className="w-full bg-[#F3F4F6] rounded-t-md h-16 flex items-end overflow-hidden">
                                    <div
                                      className="w-full bg-[#111827] rounded-t-md"
                                      style={{ height: `${Math.max(8, Math.round((d.turns / maxTurns) * 100))}%` }}
                                    />
                                  </div>
                                  <span className="text-[10px] text-[#9CA3AF]">{d.dateIst.slice(5)}</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="rounded-xl border border-[#E5E7EB] p-5 space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                              By Feature
                            </div>
                            {featureEntries.length === 0 ? (
                              <p className="text-xs text-[#6B7280]">No AI turns recorded yet today.</p>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {featureEntries.map(([feat, count]) => (
                                  <div key={feat} className="rounded-lg bg-[#F8F9FA] px-3.5 py-2.5 flex items-center justify-between">
                                    <span className="text-xs font-medium text-[#374151] capitalize">
                                      {feat.replace(/_/g, ' ')}
                                    </span>
                                    <span className="text-sm font-semibold text-[#111827]">{count}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {settingsSubTab === 'personalization' && (
                  <form onSubmit={handleSavePersonalization} className="space-y-6">
                    <div>
                      <h2 className="text-lg font-semibold text-[#111827]">Personalization</h2>
                      <p className="text-xs text-[#6B7280] mt-1">
                        Configure your identity, timezone, AI providers, and standing instructions.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Owner name
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.ownerName ?? ''}
                          onChange={(e) =>
                            setSettingsDraft((p) => ({ ...p, ownerName: e.target.value }))
                          }
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-sm focus:outline-none focus:border-[#111827]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Timezone
                        </label>
                        <select
                          value={settingsDraft.timezone || 'Asia/Kolkata'}
                          onChange={(e) =>
                            setSettingsDraft((p) => ({ ...p, timezone: e.target.value }))
                          }
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-sm focus:outline-none focus:border-[#111827]"
                        >
                          {TIMEZONES.map((tz) => (
                            <option key={tz} value={tz}>
                              {tz}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* General Instructions */}
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        General instructions
                      </label>
                      <textarea
                        rows={4}
                        value={settingsDraft.personalInstructions ?? ''}
                        onChange={(e) =>
                          setSettingsDraft((p) => ({ ...p, personalInstructions: e.target.value }))
                        }
                        placeholder="Describe your writing style, sign-off preferences, VIP clients, and priorities…"
                        className="w-full rounded-xl border border-[#E5E7EB] p-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="h-9 px-4 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-50 cursor-pointer"
                    >
                      {savingSettings ? 'Saving…' : 'Save changes'}
                    </button>
                  </form>
                )}

                {/* 2. BROWSER VAULT */}
                {settingsSubTab === 'vault' && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-lg font-semibold text-[#111827]">Browser Vault</h2>
                      <p className="text-xs text-[#6B7280] mt-1">
                        Store encrypted credentials for web tasks. Passwords are masked after saving.
                      </p>
                    </div>

                    <form
                      onSubmit={handleSaveVaultLogin}
                      className="rounded-2xl border border-[#E5E7EB] bg-white p-5 space-y-4"
                    >
                      <h3 className="text-sm font-semibold text-[#111827]">
                        Add or rotate a login
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-[#6B7280] mb-1">
                            Alias
                          </label>
                          <input
                            type="text"
                            value={vaultForm.alias}
                            onChange={(e) =>
                              setVaultForm((p) => ({ ...p, alias: e.target.value }))
                            }
                            placeholder="e.g. Stripe Dashboard"
                            className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#111827]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#6B7280] mb-1">
                            Website origin
                          </label>
                          <input
                            type="text"
                            value={vaultForm.origin}
                            onChange={(e) =>
                              setVaultForm((p) => ({ ...p, origin: e.target.value }))
                            }
                            placeholder="https://dashboard.stripe.com"
                            className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#111827]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#6B7280] mb-1">
                            Username
                          </label>
                          <input
                            type="text"
                            value={vaultForm.username}
                            onChange={(e) =>
                              setVaultForm((p) => ({ ...p, username: e.target.value }))
                            }
                            placeholder="naveen@brandmintai.io"
                            className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#111827]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#6B7280] mb-1">
                            Password
                          </label>
                          <div className="relative">
                            <input
                              type={showVaultPassword ? 'text' : 'password'}
                              value={vaultForm.password}
                              onChange={(e) =>
                                setVaultForm((p) => ({ ...p, password: e.target.value }))
                              }
                              placeholder="••••••••"
                              className="w-full h-9 pl-3 pr-9 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#111827]"
                              required
                            />
                            <button
                              type="button"
                              onClick={() => setShowVaultPassword((v) => !v)}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                            >
                              {showVaultPassword ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                      <button
                        type="submit"
                        className="h-9 px-4 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] cursor-pointer"
                      >
                        Save login
                      </button>
                    </form>

                    {/* Saved Logins */}
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                        Saved logins ({vaultLogins.length})
                      </h3>
                      {vaultLogins.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[#E5E7EB] p-5 text-xs text-[#6B7280]">
                          No logins saved in your Browser Vault yet.
                        </div>
                      ) : (
                        vaultLogins.map((v) => (
                          <div
                            key={v.id}
                            className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <Lock className="w-3.5 h-3.5 text-[#10B981]" />
                                <span className="text-sm font-medium text-[#111827] truncate">
                                  {v.alias}
                                </span>
                                {(v as VaultLogin & { hasEncryptedSecret?: boolean }).hasEncryptedSecret ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-700">
                                    AES-256 Origin-Locked
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                                {v.origin} · {v.username} · {v.passwordMasked}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteVaultLogin(v.id)}
                              className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#DC2626] hover:bg-red-50 cursor-pointer"
                              title="Remove login"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* 3. PERMISSIONS */}
                {settingsSubTab === 'permissions' && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-lg font-semibold text-[#111827]">Permissions</h2>
                      <p className="text-xs text-[#6B7280] mt-1">
                        Control outbound messaging guardrails, blocked chats, and hard rules.
                      </p>
                    </div>

                    {/* Global Send Policy */}
                    <div className="rounded-2xl border border-[#E5E7EB] p-5 space-y-3">
                      <h3 className="text-sm font-semibold text-[#111827]">Message other chats</h3>
                      <p className="text-xs text-[#6B7280]">
                        Choose whether Qone drafts for your approval or pauses all outbound sends.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        {(
                          [
                            {
                              id: 'ask_first',
                              title: 'Ask me first',
                              desc: 'Queue every outbound message for explicit approval.',
                            },
                            {
                              id: 'never',
                              title: 'Never (Emergency pause)',
                              desc: 'Block all outbound messages to other chats immediately.',
                            },
                          ] as const
                        ).map((opt) => {
                          const current: GlobalSendPolicy =
                            workspace?.settings?.globalSendPolicy || 'ask_first';
                          const selected = current === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                mutateWorkspace(
                                  {
                                    action: 'update_settings',
                                    settings: {
                                      globalSendPolicy: opt.id,
                                      approvalFirstMode: opt.id === 'ask_first',
                                    },
                                  },
                                  (prev) => ({
                                    ...prev,
                                    settings: {
                                      ...prev.settings,
                                      globalSendPolicy: opt.id,
                                      approvalFirstMode: opt.id === 'ask_first',
                                    },
                                  }),
                                  `Outbound policy set to ${opt.title}`
                                )
                              }
                              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                                selected
                                  ? opt.id === 'never'
                                    ? 'border-[#DC2626] bg-red-50/40'
                                    : 'border-[#111827] bg-[#F8F9FA]'
                                  : 'border-[#E5E7EB] bg-white hover:bg-[#F8F9FA]'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-[#111827]">
                                  {opt.title}
                                </span>
                                {selected && (
                                  <CheckCircle2
                                    className={`w-4 h-4 ${
                                      opt.id === 'never' ? 'text-[#DC2626]' : 'text-[#111827]'
                                    }`}
                                  />
                                )}
                              </div>
                              <p className="text-[11px] text-[#6B7280] mt-1">{opt.desc}</p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Auto-manage labels */}
                    <div className="rounded-2xl border border-[#E5E7EB] p-5 flex items-center justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-[#111827]">Auto-manage labels</h3>
                        <p className="text-xs text-[#6B7280] mt-0.5">
                          Automatically triage chats into Needs you, Waiting, and Later.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const nextVal = !(workspace?.settings?.autoManageLabels ?? true);
                          mutateWorkspace(
                            { action: 'update_settings', settings: { autoManageLabels: nextVal } },
                            (prev) => ({
                              ...prev,
                              settings: { ...prev.settings, autoManageLabels: nextVal },
                            })
                          );
                        }}
                        className={`w-10 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                          (workspace?.settings?.autoManageLabels ?? true)
                            ? 'bg-[#111827]'
                            : 'bg-[#E5E7EB]'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                            (workspace?.settings?.autoManageLabels ?? true)
                              ? 'translate-x-4'
                              : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Blocked chats manager */}
                    <div className="rounded-2xl border border-[#E5E7EB] p-5 space-y-3">
                      <h3 className="text-sm font-semibold text-[#111827]">Blocked chats</h3>
                      <p className="text-xs text-[#6B7280]">
                        Qone will completely ignore messages from blocked chats.
                      </p>

                      {chats.filter((c) => c.permission !== 'blocked').length > 0 && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <select
                            value={blockChatSelect}
                            onChange={(e) => setBlockChatSelect(e.target.value)}
                            className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
                          >
                            <option value="">Select a chat to block…</option>
                            {chats
                              .filter((c) => c.permission !== 'blocked')
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} (+{c.phone})
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            disabled={!blockChatSelect}
                            onClick={async () => {
                              if (!blockChatSelect) return;
                              await mutateWorkspace(
                                {
                                  action: 'set_chat_permission',
                                  chatId: blockChatSelect,
                                  permission: 'blocked',
                                },
                                (prev) => ({
                                  ...prev,
                                  chats: prev.chats.map((c) =>
                                    c.id === blockChatSelect ? { ...c, permission: 'blocked' } : c
                                  ),
                                }),
                                'Chat blocked'
                              );
                              setBlockChatSelect('');
                            }}
                            className="h-9 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            Block
                          </button>
                        </div>
                      )}

                      <div className="space-y-1.5 pt-1">
                        {chats.filter((c) => c.permission === 'blocked').length === 0 ? (
                          <p className="text-xs text-[#9CA3AF]">No chats blocked.</p>
                        ) : (
                          chats
                            .filter((c) => c.permission === 'blocked')
                            .map((c) => (
                              <div
                                key={c.id}
                                className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#F8F9FA] border border-[#E5E7EB]"
                              >
                                <span className="text-xs font-medium text-[#111827]">
                                  {c.name}{' '}
                                  <span className="text-[#6B7280] font-normal">+{c.phone}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    mutateWorkspace(
                                      {
                                        action: 'set_chat_permission',
                                        chatId: c.id,
                                        permission: 'read_only',
                                      },
                                      (prev) => ({
                                        ...prev,
                                        chats: prev.chats.map((x) =>
                                          x.id === c.id ? { ...x, permission: 'read_only' } : x
                                        ),
                                      }),
                                      `Unblocked ${c.name}`
                                    )
                                  }
                                  className="text-xs font-medium text-[#111827] hover:underline cursor-pointer"
                                >
                                  Unblock
                                </button>
                              </div>
                            ))
                        )}
                      </div>
                    </div>

                    {/* Hard Rules Line-by-Line Editor */}
                    <div className="rounded-2xl border border-[#E5E7EB] p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Shield className="w-4 h-4 text-[#111827]" />
                        <h3 className="text-sm font-semibold text-[#111827]">Hard rules</h3>
                      </div>
                      <p className="text-xs text-[#6B7280]">
                        Non-negotiable boundaries Qone must never violate.
                      </p>

                      <div className="space-y-2">
                        {hardRules.map((rule, idx) => (
                          <div
                            key={`${rule}-${idx}`}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#F8F9FA] border border-[#E5E7EB]"
                          >
                            <span className="text-xs text-[#111827] break-words min-w-0">{rule}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveHardRule(idx)}
                              className="text-[#6B7280] hover:text-[#DC2626] p-0.5 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      <form onSubmit={handleAddHardRule} className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={newHardRule}
                          onChange={(e) => setNewHardRule(e.target.value)}
                          placeholder="e.g. Never quote discounts above 10% without asking me"
                          className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs focus:outline-none focus:border-[#111827]"
                        />
                        <button
                          type="submit"
                          className="h-9 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] cursor-pointer shrink-0"
                        >
                          Add rule
                        </button>
                      </form>
                    </div>
                  </div>
                )}

                {/* 4. SKILLS */}
                {settingsSubTab === 'skills' && (
                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-lg font-semibold text-[#111827]">Skills</h2>
                        <p className="text-xs text-[#6B7280] mt-1">
                          Focused executive behaviors your assistant follows across chats.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setNewSkillOpen((v) => !v)}
                        className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        New skill
                      </button>
                    </div>

                    {newSkillOpen && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newSkillForm.name.trim()) return;
                          await handleSaveSkill({
                            id: `skill-custom-${Date.now()}`,
                            name: newSkillForm.name.trim(),
                            type: 'custom',
                            description: newSkillForm.description.trim(),
                            instructions: newSkillForm.instructions.trim(),
                            enabled: true,
                            updatedAt: new Date().toISOString(),
                          });
                          setNewSkillForm({ name: '', description: '', instructions: '' });
                          setNewSkillOpen(false);
                        }}
                        className="rounded-2xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 space-y-3"
                      >
                        <input
                          type="text"
                          value={newSkillForm.name}
                          onChange={(e) =>
                            setNewSkillForm((p) => ({ ...p, name: e.target.value }))
                          }
                          placeholder="Skill name (e.g. Investor Update Tone)"
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
                          required
                        />
                        <input
                          type="text"
                          value={newSkillForm.description}
                          onChange={(e) =>
                            setNewSkillForm((p) => ({ ...p, description: e.target.value }))
                          }
                          placeholder="Short description"
                          className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
                        />
                        <textarea
                          rows={3}
                          value={newSkillForm.instructions}
                          onChange={(e) =>
                            setNewSkillForm((p) => ({ ...p, instructions: e.target.value }))
                          }
                          placeholder="Instructions for Q1…"
                          className="w-full rounded-lg border border-[#E5E7EB] bg-white p-3 text-xs"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setNewSkillOpen(false)}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#6B7280] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
                          >
                            Create skill
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Your skills */}
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                        Your skills
                      </h3>
                      {assistantSkills.filter((s) => s.type === 'custom').length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[#E5E7EB] p-4 text-xs text-[#6B7280]">
                          No custom skills yet. Create one to teach Qone your own playbook.
                        </div>
                      ) : (
                        assistantSkills
                          .filter((s) => s.type === 'custom')
                          .map((skill) => (
                            <SkillRow
                              key={skill.id}
                              skill={skill}
                              editing={editingSkillId === skill.id}
                              draftText={skillInstructionDraft}
                              onStartEdit={() => {
                                setEditingSkillId(skill.id);
                                setSkillInstructionDraft(skill.instructions);
                              }}
                              onCancelEdit={() => setEditingSkillId(null)}
                              onDraftChange={setSkillInstructionDraft}
                              onSaveEdit={async () => {
                                await handleSaveSkill({
                                  ...skill,
                                  instructions: skillInstructionDraft,
                                  updatedAt: new Date().toISOString(),
                                });
                                setEditingSkillId(null);
                              }}
                              onToggle={() =>
                                mutateWorkspace(
                                  {
                                    action: 'toggle_assistant_skill',
                                    id: skill.id,
                                    enabled: !skill.enabled,
                                  },
                                  (prev) => ({
                                    ...prev,
                                    assistantSkills: (prev.assistantSkills ?? []).map((s) =>
                                      s.id === skill.id ? { ...s, enabled: !skill.enabled } : s
                                    ),
                                  })
                                )
                              }
                              onDelete={() => handleDeleteSkill(skill.id)}
                            />
                          ))
                      )}
                    </div>

                    {/* Built-in skills */}
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                        Built-in skills
                      </h3>
                      {assistantSkills
                        .filter((s) => s.type === 'builtin')
                        .map((skill) => (
                          <SkillRow
                            key={skill.id}
                            skill={skill}
                            editing={editingSkillId === skill.id}
                            draftText={skillInstructionDraft}
                            onStartEdit={() => {
                              setEditingSkillId(skill.id);
                              setSkillInstructionDraft(skill.instructions);
                            }}
                            onCancelEdit={() => setEditingSkillId(null)}
                            onDraftChange={setSkillInstructionDraft}
                            onSaveEdit={async () => {
                              await handleSaveSkill({
                                ...skill,
                                instructions: skillInstructionDraft,
                                updatedAt: new Date().toISOString(),
                              });
                              setEditingSkillId(null);
                            }}
                            onToggle={() =>
                              mutateWorkspace(
                                {
                                  action: 'toggle_assistant_skill',
                                  id: skill.id,
                                  enabled: !skill.enabled,
                                },
                                (prev) => ({
                                  ...prev,
                                  assistantSkills: (prev.assistantSkills ?? []).map((s) =>
                                    s.id === skill.id ? { ...s, enabled: !skill.enabled } : s
                                  ),
                                })
                              )
                            }
                          />
                        ))}
                    </div>
                  </div>
                )}

                {/* 5b. PLANS, BILLING & QONE FLOW WEBHOOK */}
                {settingsSubTab === 'billing' && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-lg font-semibold text-[#111827]">Plans, Billing &amp; Qone Flow API</h2>
                      <p className="text-xs text-[#6B7280] mt-1">
                        Manage your Qone subscription tier, referral rewards, autonomous toggles, and Wispr Flow / Otter external webhook key.
                      </p>
                    </div>

                    {/* Autonomous & Voice Mode Toggles */}
                    <div className="rounded-2xl border border-[#E5E7EB] divide-y divide-[#E5E7EB] bg-white">
                      <div className="p-4 flex items-center justify-between gap-4">
                        <div>
                          <div className="text-sm font-medium text-[#111827]">Proactive Auto-Draft Suggestions</div>
                          <div className="text-xs text-[#6B7280]">
                            Automatically push ready-to-approve 👍 reply cards on WhatsApp when real contacts ask you something.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const nextVal = workspace?.settings?.proactiveDraftSuggestions === false;
                            await mutateWorkspace(
                              { action: 'update_settings', settings: { proactiveDraftSuggestions: nextVal } },
                              (prev) => ({
                                ...prev,
                                settings: { ...prev.settings, proactiveDraftSuggestions: nextVal },
                              }),
                              nextVal ? 'Proactive auto-drafts enabled' : 'Proactive auto-drafts paused'
                            );
                          }}
                          className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer ${
                            workspace?.settings?.proactiveDraftSuggestions !== false
                              ? 'bg-emerald-600 text-white'
                              : 'border border-[#E5E7EB] text-[#6B7280]'
                          }`}
                        >
                          {workspace?.settings?.proactiveDraftSuggestions !== false ? 'Enabled' : 'Paused'}
                        </button>
                      </div>

                      <div className="p-4 flex items-center justify-between gap-4">
                        <div>
                          <div className="text-sm font-medium text-[#111827]">Voice-First Driving Mode</div>
                          <div className="text-xs text-[#6B7280]">
                            When you send a WhatsApp voice note to Qone, reply with both text and a spoken AI voice note.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            const nextVal = !workspace?.settings?.voiceReplyMode;
                            await mutateWorkspace(
                              { action: 'update_settings', settings: { voiceReplyMode: nextVal } },
                              (prev) => ({
                                ...prev,
                                settings: { ...prev.settings, voiceReplyMode: nextVal },
                              }),
                              nextVal ? 'Voice-First mode enabled' : 'Voice-First mode disabled'
                            );
                          }}
                          className={`h-8 px-3 rounded-lg text-xs font-medium cursor-pointer ${
                            workspace?.settings?.voiceReplyMode
                              ? 'bg-emerald-600 text-white'
                              : 'border border-[#E5E7EB] text-[#6B7280]'
                          }`}
                        >
                          {workspace?.settings?.voiceReplyMode ? 'Enabled' : 'Off'}
                        </button>
                      </div>
                    </div>

                    {/* Qone Flow External Webhook (Wispr Flow / Otter / Fireflies / Tasker) */}
                    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-[#111827]">Qone Flow External Webhook (Wispr / Otter / Tasker)</h3>
                          <p className="text-xs text-[#6B7280]">
                            POST transcripts or call recordings from any external app straight into your Unified Context Vault.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await mutateWorkspace({ action: 'generate_flow_api_key' }, undefined, 'Generated new Qone Flow API Key');
                            await fetchWorkspace();
                          }}
                          className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer shrink-0 self-start sm:self-auto"
                        >
                          {workspace?.settings?.qoneFlowApiKey ? 'Regenerate Key' : 'Generate API Key'}
                        </button>
                      </div>
                      {workspace?.settings?.qoneFlowApiKey && (
                        <div className="rounded-xl bg-[#F8F9FA] border border-[#E5E7EB] p-3 space-y-1.5 overflow-x-auto">
                          <div className="text-[11px] font-mono text-[#111827] break-all">
                            POST {typeof window !== 'undefined' ? window.location.origin : 'https://qone.agentarjun.tech'}/api/context/ingest?key={workspace.settings.qoneFlowApiKey}
                          </div>
                          <div className="text-[11px] text-[#6B7280] break-all">
                            Body: <code className="font-mono">{`{"transcript": "...", "source": "gmeet", "clientName": "Acme"}`}</code>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Subscription Tiers & Referrals */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {[
                        { id: 'starter', name: 'Starter', price: '₹999/mo', quota: '500 AI turns/day · 1 WhatsApp · Google Workspace' },
                        { id: 'pro', name: 'Pro Founder', price: '₹2,499/mo', quota: '1,500 AI turns/day · Qone Flow · Proposals & Missions' },
                        { id: 'agency', name: 'Agency / Team', price: '₹5,999/mo', quota: '5,000 AI turns/day · Multi-seat Team & n8n Workflows' },
                      ].map((tier) => {
                        const active = (workspace?.billing?.plan || 'pro') === tier.id;
                        return (
                          <div
                            key={tier.id}
                            className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                              active ? 'border-emerald-500 bg-emerald-50/30' : 'border-[#E5E7EB] bg-white'
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between">
                                <span className="text-sm font-semibold text-[#111827]">{tier.name}</span>
                                {active && (
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                                    Active
                                  </span>
                                )}
                              </div>
                              <div className="text-lg font-bold text-[#111827] mt-1">{tier.price}</div>
                              <p className="text-[11px] text-[#6B7280] mt-1 leading-relaxed">{tier.quota}</p>
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                await mutateWorkspace(
                                  { action: 'update_billing', plan: tier.id },
                                  undefined,
                                  `Switched workspace to ${tier.name}`
                                );
                                await fetchWorkspace();
                              }}
                              className={`h-8 rounded-lg text-xs font-medium cursor-pointer ${
                                active
                                  ? 'border border-emerald-600 text-emerald-700 bg-white'
                                  : 'bg-[#111827] text-white'
                              }`}
                            >
                              {active ? 'Current Plan' : `Select ${tier.name}`}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#111827]">Referral Program — Give 1 Month, Get 1 Month</div>
                        <div className="text-xs text-[#6B7280] mt-0.5 break-words">
                          Code: <code className="font-mono font-semibold text-[#111827]">{workspace?.billing?.referralCode || 'QONE-FOUNDER-2026'}</code> · {workspace?.billing?.referralsCount || 0} referrals · {workspace?.billing?.freeMonthsEarned || 0} free months earned
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            `Try Qone — my WhatsApp AI Chief of Staff: https://qone.agentarjun.tech/login (Referral code: ${workspace?.billing?.referralCode || 'QONE-FOUNDER-2026'})`,
                            'ref-code',
                            'Copied referral invite!'
                          )
                        }
                        className="h-8 px-3 rounded-lg border border-[#E5E7EB] text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-auto"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy Invite
                      </button>
                    </div>
                  </div>
                )}

                {/* 5. ACCOUNT */}
                {settingsSubTab === 'account' && (
                  <div className="space-y-6">
                    <div>
                      <h2 className="text-lg font-semibold text-[#111827]">Account</h2>
                      <p className="text-xs text-[#6B7280] mt-1">
                        Workspace identity, WhatsApp link management, and reset controls.
                      </p>
                    </div>

                    <div className="rounded-2xl border border-[#E5E7EB] divide-y divide-[#E5E7EB]">
                      <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs text-[#6B7280]">Organization ID</div>
                          <code className="text-xs font-mono text-[#111827] mt-0.5 block break-all">
                            {workspace?.settings?.orgId || 'org_Q1_default'}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              workspace?.settings?.orgId || 'org_Q1_default',
                              'org-id',
                              'Copied Organization ID'
                            )
                          }
                          className="h-8 px-3 rounded-lg border border-[#E5E7EB] text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          {copiedId === 'org-id' ? (
                            <Check className="w-3.5 h-3.5 text-[#10B981]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copy
                        </button>
                      </div>

                      <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="text-xs text-[#6B7280]">Member since</div>
                          <div className="text-sm font-medium text-[#111827] mt-0.5">
                            {formatDateLabel(
                              workspace?.settings?.memberSince || workspace?.updatedAt
                            )}
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-[#F4F4F6] text-[#111827] shrink-0">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              bridge.waLoggedIn ? 'bg-[#10B981]' : 'bg-amber-400'
                            }`}
                          />
                          {bridge.waLoggedIn ? 'WhatsApp linked' : 'WhatsApp unlinked'}
                        </span>
                      </div>

                      <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#111827]">
                            WhatsApp Connection
                          </div>
                          <div className="text-xs text-[#6B7280]">
                            Reconnect your device or reset the local WhatsApp Web session.
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewWorkspace(false);
                              setOnboardingStep('qr');
                              setActiveTab('today');
                            }}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] cursor-pointer"
                          >
                            Reconnect QR
                          </button>
                          <button
                            type="button"
                            disabled={bridgeBusy}
                            onClick={async () => {
                              await callBridge('reset-session');
                              showToast('WhatsApp session reset', 'neutral');
                            }}
                            className="h-8 px-3 rounded-lg border border-[#E5E7EB] text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] cursor-pointer"
                          >
                            Reset Session
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* MOBILE APP, PUSH PREFS, BIOMETRIC LOCK & PLAY STORE SELF-SERVICE DELETION */}
                    <MobileAppSettingsCard
                      mobilePrefs={workspace?.mobilePrefs}
                      isAndroidApp={androidBridge.isAndroidApp}
                      appVersion={androidBridge.appVersion}
                      canInstallPwa={androidBridge.canInstallPwa}
                      onPromptPwaInstall={androidBridge.promptPwaInstall}
                      onToggleNativeBiometric={androidBridge.toggleBiometricLock}
                      onWorkspaceRefresh={(ws) => {
                        if (ws) setWorkspace(ws);
                        else void fetchWorkspace();
                      }}
                    />

                    {/* DANGER ZONE */}
                    <div className="rounded-2xl border border-red-200 bg-red-50/40 p-5 space-y-3">
                      <div className="flex items-center gap-2 text-[#DC2626]">
                        <AlertTriangle className="w-4 h-4" />
                        <h3 className="text-sm font-semibold">Danger zone</h3>
                      </div>
                      <p className="text-xs text-[#6B7280] leading-relaxed">
                        Resetting your workspace permanently clears synced chats, approval history,
                        missions, vault logins, and MCP grants. Type{' '}
                        <code className="font-mono font-semibold text-[#DC2626]">DELETE</code> below
                        to confirm.
                      </p>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={deleteConfirm}
                          onChange={(e) => setDeleteConfirm(e.target.value)}
                          placeholder="Type DELETE"
                          className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs font-mono text-[#111827] focus:outline-none focus:border-[#DC2626] w-full sm:w-auto"
                        />
                        <button
                          type="button"
                          disabled={deleteConfirm !== 'DELETE' || resettingWorkspace}
                          onClick={handleResetWorkspace}
                          className="h-9 px-4 rounded-lg bg-[#DC2626] text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          {resettingWorkspace ? 'Resetting…' : 'Reset workspace'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* MOBILE BOTTOM NAVIGATION BAR + VOICE / ASK QONE ACTION (auto-hidden inside native Android shell) */}
      <MobileBottomNav
        activeTab={activeTab}
        onSelectTab={(tab) => setActiveTab(tab)}
        pendingApprovalsCount={pendingApprovals.length}
        hideWhenAndroidNative={androidBridge.isAndroidApp}
        onVoiceOrAsk={() => {
          if (androidBridge.isAndroidApp) {
            androidBridge.triggerVoiceInput();
          } else {
            setActiveTab('today');
            setMobileTodayPane('assistant');
          }
        }}
      />

      {/* NEW MISSION MODAL */}
      {missionModalOpen && (
        <div className="fixed inset-0 bg-black/25 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateMission}
            className="w-full max-w-md rounded-2xl bg-white border border-[#E5E7EB] shadow-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">New Mission</h2>
              <button
                type="button"
                onClick={() => setMissionModalOpen(false)}
                className="text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                value={newMission.title}
                onChange={(e) => setNewMission((p) => ({ ...p, title: e.target.value }))}
                placeholder="Mission title (e.g. Vendor Proposal Sign-Off)"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                required
              />
              <textarea
                rows={3}
                value={newMission.goal}
                onChange={(e) => setNewMission((p) => ({ ...p, goal: e.target.value }))}
                placeholder="Goal & escalation rules…"
                className="w-full rounded-lg border border-[#E5E7EB] p-3 text-xs"
                required
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={newMission.targetName}
                  onChange={(e) => setNewMission((p) => ({ ...p, targetName: e.target.value }))}
                  placeholder="Contact name"
                  className="h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                />
                <input
                  type="text"
                  value={newMission.targetPhone}
                  onChange={(e) => setNewMission((p) => ({ ...p, targetPhone: e.target.value }))}
                  placeholder="Phone (e.g. 9198...)"
                  className="h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={newMission.deadlineIst}
                  onChange={(e) => setNewMission((p) => ({ ...p, deadlineIst: e.target.value }))}
                  placeholder="Deadline (IST)"
                  className="h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                />
                <input
                  type="number"
                  min={1}
                  value={newMission.checkInIntervalHours}
                  onChange={(e) =>
                    setNewMission((p) => ({
                      ...p,
                      checkInIntervalHours: Number(e.target.value) || 24,
                    }))
                  }
                  placeholder="Check-in hours"
                  className="h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-[#111827] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newMission.requireApproval}
                  onChange={(e) =>
                    setNewMission((p) => ({ ...p, requireApproval: e.target.checked }))
                  }
                  className="rounded border-[#E5E7EB]"
                />
                Require my approval before sending follow-ups
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMissionModalOpen(false)}
                className="h-9 px-3.5 rounded-lg border border-[#E5E7EB] text-xs text-[#6B7280] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
              >
                Create Mission
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW AUTOMATION MODAL */}
      {automationModalOpen && (
        <div className="fixed inset-0 bg-black/25 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAutomation}
            className="w-full max-w-md rounded-2xl bg-white border border-[#E5E7EB] shadow-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">New Automation</h2>
              <button
                type="button"
                onClick={() => setAutomationModalOpen(false)}
                className="text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                value={newAuto.name}
                onChange={(e) => setNewAuto((p) => ({ ...p, name: e.target.value }))}
                placeholder="Automation name"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                required
              />
              <input
                type="text"
                value={newAuto.description}
                onChange={(e) => setNewAuto((p) => ({ ...p, description: e.target.value }))}
                placeholder="Short description"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={newAuto.type}
                  onChange={(e) =>
                    setNewAuto((p) => ({
                      ...p,
                      type: e.target.value as ClawAutomation['type'],
                    }))
                  }
                  className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs"
                >
                  <option value="morning_briefing">Morning Briefing</option>
                  <option value="commitment_digest">Commitment Digest</option>
                  <option value="team_checkin">Team Check-in</option>
                  <option value="custom_prompt">Custom Prompt</option>
                </select>
                <input
                  type="time"
                  value={newAuto.scheduleTimeIst}
                  onChange={(e) =>
                    setNewAuto((p) => ({ ...p, scheduleTimeIst: e.target.value }))
                  }
                  className="h-9 px-3 rounded-lg border border-[#E5E7EB] text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {ALL_DAYS.map((day) => {
                  const active = newAuto.days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() =>
                        setNewAuto((p) => ({
                          ...p,
                          days: active ? p.days.filter((d) => d !== day) : [...p.days, day],
                        }))
                      }
                      className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        active ? 'bg-[#111827] text-white' : 'bg-[#F4F4F6] text-[#6B7280]'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
              <textarea
                rows={3}
                value={newAuto.prompt}
                onChange={(e) => setNewAuto((p) => ({ ...p, prompt: e.target.value }))}
                placeholder="Instructions to execute on schedule…"
                className="w-full rounded-lg border border-[#E5E7EB] p-3 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAutomationModalOpen(false)}
                className="h-9 px-3.5 rounded-lg border border-[#E5E7EB] text-xs text-[#6B7280] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
              >
                Save Automation
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          className={`fixed right-4 z-50 px-3.5 py-2 rounded-xl border text-xs font-medium shadow-md flex items-center gap-2 max-w-[calc(100vw-2rem)] ${
            !androidBridge.isAndroidApp ? 'bottom-16 md:bottom-4' : 'bottom-4'
          } ${
            toast.tone === 'error'
              ? 'bg-white border-red-200 text-[#DC2626]'
              : 'bg-[#111827] border-[#111827] text-white'
          }`}
        >
          {toast.tone === 'success' && <Check className="w-3.5 h-3.5 text-[#10B981]" />}
          {toast.tone === 'error' && <ShieldAlert className="w-3.5 h-3.5 text-[#DC2626]" />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}

/* SUBCOMPONENTS */

function MissionCard({
  mission,
  onTogglePause,
  onRunNow,
  onDelete,
}: {
  mission: ClawMission;
  onTogglePause: () => void;
  onRunNow: () => void;
  onDelete: () => void;
}) {
  const isPaused = mission.status === 'paused' || mission.status === 'completed';
  return (
    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-semibold text-[#111827]">{mission.title}</span>
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#F4F4F6] text-[#6B7280] capitalize">
            {mission.status.replace('_', ' ')}
          </span>
          {mission.targetName && (
            <span className="text-[11px] text-[#6B7280]">· {mission.targetName}</span>
          )}
        </div>
        <p className="text-xs text-[#6B7280] leading-relaxed">{mission.goal}</p>
        <div className="text-[11px] text-[#9CA3AF] flex items-center gap-3">
          <span>Deadline: {mission.deadlineIst}</span>
          <span>Every {mission.checkInIntervalHours}h</span>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onRunNow}
          className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 cursor-pointer"
        >
          <Play className="w-3 h-3" />
          Run Now
        </button>
        <button
          type="button"
          onClick={onTogglePause}
          className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 cursor-pointer"
        >
          {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
          {isPaused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#DC2626] hover:border-red-200 flex items-center justify-center cursor-pointer"
          title="Delete mission"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function AutomationCard({
  automation,
  onToggle,
  onRunNow,
  onDelete,
}: {
  automation: ClawAutomation;
  onToggle: () => void;
  onRunNow: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          <Bell className="w-3.5 h-3.5 text-[#6B7280]" />
          <span className="text-sm font-semibold text-[#111827]">{automation.name}</span>
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#F4F4F6] text-[#6B7280]">
            {automation.scheduleTimeIst} IST
          </span>
        </div>
        {automation.description && (
          <p className="text-xs text-[#6B7280] leading-relaxed">{automation.description}</p>
        )}
        <div className="text-[11px] text-[#9CA3AF]">
          {automation.days.join(', ')}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onRunNow}
          className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 cursor-pointer"
        >
          <Play className="w-3 h-3" />
          Run Now
        </button>
        <button
          type="button"
          onClick={onToggle}
          className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 cursor-pointer"
        >
          {automation.active ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          {automation.active ? 'Pause' : 'Resume'}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#DC2626] hover:border-red-200 flex items-center justify-center cursor-pointer"
          title="Delete automation"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function SkillRow({
  skill,
  editing,
  draftText,
  onStartEdit,
  onCancelEdit,
  onDraftChange,
  onSaveEdit,
  onToggle,
  onDelete,
}: {
  skill: AssistantSkill;
  editing: boolean;
  draftText: string;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onDraftChange: (v: string) => void;
  onSaveEdit: () => void;
  onToggle: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-[#111827]">{skill.name}</span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F4F4F6] text-[#6B7280]">
              {skill.type === 'builtin' ? 'Built-in' : 'Custom'}
            </span>
          </div>
          {skill.description && (
            <p className="text-xs text-[#6B7280] mt-0.5">{skill.description}</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={editing ? onCancelEdit : onStartEdit}
            className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] text-[11px] font-medium text-[#111827] hover:bg-[#F8F9FA] cursor-pointer"
          >
            {editing ? 'Close' : 'Edit'}
          </button>
          <button
            type="button"
            onClick={onToggle}
            className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer ${
              skill.enabled ? 'bg-[#111827]' : 'bg-[#E5E7EB]'
            }`}
          >
            <span
              className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                skill.enabled ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="p-1 text-[#6B7280] hover:text-[#DC2626] cursor-pointer"
              title="Delete skill"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {editing && (
        <div className="space-y-2 pt-2 border-t border-[#F4F4F6]">
          <textarea
            rows={3}
            value={draftText}
            onChange={(e) => onDraftChange(e.target.value)}
            className="w-full rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-3 text-xs text-[#111827] focus:bg-white focus:outline-none focus:border-[#111827]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancelEdit}
              className="h-7 px-3 rounded-lg border border-[#E5E7EB] text-xs text-[#6B7280] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSaveEdit}
              className="h-7 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium cursor-pointer"
            >
              Save instructions
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
