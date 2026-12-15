'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Key,
  LayoutDashboard,
  Lock,
  Menu,
  MessageSquare,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
  Target,
  Trash2,
  User,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import type {
  ApprovalDraft,
  ChatPermission,
  ClawAutomation,
  ClawChat,
  ClawMission,
  ClawSettings,
  ClawWorkspace,
  SkillItem,
  TriageBucket,
  WikiEntry,
} from '@/lib/types';

type SectionId =
  | 'overview'
  | 'agent'
  | 'approvals'
  | 'missions'
  | 'wiki'
  | 'skills'
  | 'settings';

interface WaBridgeStatus {
  connected: boolean;
  status: string;
  phone?: string;
  name?: string;
  hasQr?: boolean;
  lastSync?: string;
  error?: string;
}

interface SkillsApiResponse {
  skills: SkillItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  categories: { name: string; count: number }[] | string[];
}

interface AgentReceipt {
  id: string;
  targetName: string;
  targetPhone: string;
  message: string;
  status: string;
}

interface ToastState {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

const WEEK_DAYS: ClawAutomation['days'] = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
];

const WIKI_CATEGORIES: WikiEntry['category'][] = [
  'SOP',
  'Note',
  'Link',
  'Pricing',
  'Client',
  'Voice Note',
];

const QUICK_PROMPTS = [
  'Morning briefing',
  'Who is waiting on me?',
  'Save pricing SOP to wiki',
  'Draft a follow-up to my latest client',
  'Summarize pending approvals',
];

function formatRelativeTime(iso?: string): string {
  if (!iso) return 'Just now';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

function getCategoryBadgeClass(cat: WikiEntry['category']): string {
  switch (cat) {
    case 'SOP':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'Pricing':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Client':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'Link':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'Voice Note':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function getMissionStatusClass(status: ClawMission['status']): string {
  switch (status) {
    case 'active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'waiting_reply':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'completed':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'escalated':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export default function QuantumClawDashboard() {
  const [activeSection, setActiveSection] = useState<SectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [workspace, setWorkspace] = useState<ClawWorkspace | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [waStatus, setWaStatus] = useState<WaBridgeStatus>({
    connected: false,
    status: 'checking',
  });
  const [qrTimestamp, setQrTimestamp] = useState<number>(() => Date.now());
  const [qrLoadError, setQrLoadError] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Overview quick draft state
  const [quickDraftChatId, setQuickDraftChatId] = useState<string | null>(null);
  const [quickDraftText, setQuickDraftText] = useState('');

  // Agent chat state
  const [agentInput, setAgentInput] = useState('');
  const [agentSending, setAgentSending] = useState(false);
  const [agentReceipts, setAgentReceipts] = useState<AgentReceipt[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Approval Queue editable text map
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [approvalTab, setApprovalTab] = useState<'pending' | 'history'>('pending');

  // Missions & Automations state
  const [missionTab, setMissionTab] = useState<'missions' | 'automations'>('missions');
  const [showMissionForm, setShowMissionForm] = useState(false);
  const [missionForm, setMissionForm] = useState({
    title: '',
    goal: '',
    targetName: '',
    targetPhone: '',
    deadlineIst: 'Tomorrow 6:00 PM IST',
    checkInIntervalHours: 24,
    requireApproval: true,
  });
  const [showAutoForm, setShowAutoForm] = useState(false);
  const [autoForm, setAutoForm] = useState<{
    name: string;
    description: string;
    scheduleTimeIst: string;
    days: ClawAutomation['days'];
    type: ClawAutomation['type'];
    targetPhones: string;
    prompt: string;
  }>({
    name: '',
    description: '',
    scheduleTimeIst: '09:30',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    type: 'custom_prompt',
    targetPhones: '',
    prompt: '',
  });

  // Wiki state
  const [wikiSearch, setWikiSearch] = useState('');
  const [wikiCategory, setWikiCategory] = useState<'All' | WikiEntry['category']>('All');
  const [showWikiForm, setShowWikiForm] = useState(false);
  const [wikiForm, setWikiForm] = useState<{
    title: string;
    category: WikiEntry['category'];
    content: string;
    url: string;
    tags: string;
  }>({
    title: '',
    category: 'SOP',
    content: '',
    url: '',
    tags: '',
  });

  // Skills Marketplace state
  const [skillsData, setSkillsData] = useState<SkillsApiResponse>({
    skills: [],
    total: 0,
    page: 1,
    pageSize: 24,
    totalPages: 1,
    categories: [],
  });
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsSearch, setSkillsSearch] = useState('');
  const [skillsSearchDebounced, setSkillsSearchDebounced] = useState('');
  const [skillsCategory, setSkillsCategory] = useState('all');
  const [skillsPage, setSkillsPage] = useState(1);
  const [showEnabledOnly, setShowEnabledOnly] = useState(false);
  const [skillModal, setSkillModal] = useState<{
    skill: SkillItem;
    content: string;
    loading: boolean;
    fetchedAt?: string;
    error?: string;
  } | null>(null);

  // Settings local draft state
  const [settingsDraft, setSettingsDraft] = useState<ClawSettings | null>(null);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [newAuthMember, setNewAuthMember] = useState({
    name: '',
    phone: '',
    role: 'Team' as 'Owner' | 'Team',
  });

  const showToast = useCallback(
    (message: string, type: ToastState['type'] = 'success') => {
      const id = Date.now();
      setToast({ id, type, message });
      setTimeout(() => {
        setToast((prev) => (prev && prev.id === id ? null : prev));
      }, 4200);
    },
    []
  );

  const fetchWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const ws: ClawWorkspace = data.workspace ?? data;
      setWorkspace(ws);
      setSettingsDraft((prev) => prev ?? ws.settings);
    } catch (err) {
      console.error('Failed to load workspace:', err);
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const fetchWaStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/wa-bridge', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const connected = Boolean(
        data.waLoggedIn || data.connected || data.waState === 'logged_in' || data.status === 'connected'
      );
      const statusLabel = String(
        data.waState || data.status || (connected ? 'connected' : data.running ? 'qr_ready' : 'offline')
      );
      setWaStatus({
        connected,
        status: statusLabel,
        phone: data.phone || data.me?.phone,
        name: data.name || data.me?.name,
        hasQr: Boolean(
          data.hasQr ||
            data.qrAvailable ||
            (!connected && (data.running || statusLabel.includes('qr')))
        ),
        lastSync: data.lastSync || data.lastSyncAt || data.updatedAt,
        error: data.error,
      });
    } catch {
      setWaStatus((prev) => ({ ...prev, status: 'offline', connected: false }));
    }
  }, []);

  // Initial load & periodic polling
  useEffect(() => {
    fetchWorkspace();
    fetchWaStatus();
    const timer = setInterval(() => {
      fetchWaStatus();
    }, 10000);
    return () => clearInterval(timer);
  }, [fetchWorkspace, fetchWaStatus]);

  // Auto-refresh QR code when on settings tab and not connected
  useEffect(() => {
    if (activeSection !== 'settings' || waStatus.connected) return;
    setQrTimestamp(Date.now());
    setQrLoadError(false);
    const qrTimer = setInterval(() => {
      setQrTimestamp(Date.now());
      setQrLoadError(false);
    }, 6000);
    return () => clearInterval(qrTimer);
  }, [activeSection, waStatus.connected]);

  // Debounce skills search
  useEffect(() => {
    const t = setTimeout(() => {
      setSkillsSearchDebounced(skillsSearch);
      setSkillsPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [skillsSearch]);

  // Load skills catalog
  const fetchSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const pageSize = 24;
      const params = new URLSearchParams();
      if (skillsSearchDebounced.trim()) params.set('q', skillsSearchDebounced.trim());
      if (skillsCategory !== 'all') params.set('category', skillsCategory);
      params.set('limit', String(pageSize));
      params.set('offset', String((skillsPage - 1) * pageSize));
      if (showEnabledOnly) params.set('enabledOnly', 'true');

      const res = await fetch(`/api/skills?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const total = Number(data.total ?? 0);
      const counts: Record<string, number> = data.categoryCounts || {};
      const rawCats: string[] = Array.isArray(data.categories) ? data.categories : [];
      const categories = rawCats.map((c) =>
        typeof c === 'string' ? { name: c, count: counts[c] ?? 0 } : c
      );

      setSkillsData({
        skills: Array.isArray(data.items) ? data.items : Array.isArray(data.skills) ? data.skills : [],
        total,
        page: skillsPage,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        categories,
      });
    } catch (err) {
      console.error('Failed to load skills:', err);
    } finally {
      setSkillsLoading(false);
    }
  }, [skillsSearchDebounced, skillsCategory, skillsPage, showEnabledOnly]);

  useEffect(() => {
    if (activeSection === 'skills') {
      fetchSkills();
    }
  }, [activeSection, fetchSkills]);

  // Scroll agent chat to bottom on new messages
  useEffect(() => {
    if (activeSection === 'agent') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [workspace?.agentHistory?.length, agentReceipts.length, activeSection]);

  // Sync draft edits when approvals load
  useEffect(() => {
    if (!workspace?.approvals) return;
    setDraftEdits((prev) => {
      const next = { ...prev };
      for (const a of workspace.approvals) {
        if (next[a.id] === undefined) {
          next[a.id] = a.message;
        }
      }
      return next;
    });
  }, [workspace?.approvals]);

  // Helper to persist partial workspace updates
  const patchWorkspace = useCallback(
    async (payload: Record<string, unknown>, successMsg?: string) => {
      try {
        let res = await fetch('/api/workspace', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.status === 405) {
          res = await fetch('/api/workspace', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `Request failed (${res.status})`);
        }
        const updated: ClawWorkspace | undefined = data.workspace ?? (data.settings ? data : undefined);
        if (updated) {
          setWorkspace(updated);
          if (payload.action === 'update_settings' || payload.settings) {
            setSettingsDraft(updated.settings);
          }
        } else {
          await fetchWorkspace();
        }
        if (successMsg) showToast(successMsg, 'success');
        return data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Operation failed';
        showToast(msg, 'error');
        return null;
      }
    },
    [fetchWorkspace, showToast]
  );

  // Derived metrics
  const visibleChats = useMemo(
    () => (workspace?.chats || []).filter((c) => c.permission !== 'blocked'),
    [workspace?.chats]
  );

  const needsYouChats = useMemo(
    () => visibleChats.filter((c) => c.triage === 'needs_you'),
    [visibleChats]
  );
  const waitingChats = useMemo(
    () => visibleChats.filter((c) => c.triage === 'waiting'),
    [visibleChats]
  );
  const laterChats = useMemo(
    () => visibleChats.filter((c) => c.triage === 'later'),
    [visibleChats]
  );

  const pendingApprovals = useMemo(
    () => (workspace?.approvals || []).filter((a) => a.status === 'pending'),
    [workspace?.approvals]
  );

  const historyApprovals = useMemo(
    () => (workspace?.approvals || []).filter((a) => a.status !== 'pending'),
    [workspace?.approvals]
  );

  const activeMissionsCount = useMemo(
    () =>
      (workspace?.missions || []).filter(
        (m) => m.status === 'active' || m.status === 'waiting_reply'
      ).length,
    [workspace?.missions]
  );

  const filteredWiki = useMemo(() => {
    const entries = workspace?.wiki || [];
    const q = wikiSearch.trim().toLowerCase();
    return entries.filter((entry) => {
      if (wikiCategory !== 'All' && entry.category !== wikiCategory) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        entry.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [workspace?.wiki, wikiSearch, wikiCategory]);

  // Actions
  const handleSendMorningBriefing = async () => {
    setBusyAction('morning_briefing');
    try {
      const bridgeRes = await fetch('/api/wa-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-briefing-now' }),
      });
      if (bridgeRes.ok) {
        await fetchWorkspace();
        showToast('Morning Briefing sent to your WhatsApp!', 'success');
        return;
      }

      // Fallback to Agent Playground briefing if worker is offline
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Morning briefing',
          source: 'web_agent',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to generate morning briefing');
      if (data.state) setWorkspace(data.state);
      else await fetchWorkspace();
      showToast('Morning Briefing generated in Agent Chat!', 'info');
      setActiveSection('agent');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send briefing', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMoveTriage = async (chatId: string, triage: TriageBucket) => {
    if (!workspace) return;
    const updatedChats = workspace.chats.map((c) =>
      c.id === chatId ? { ...c, triage } : c
    );
    setWorkspace({ ...workspace, chats: updatedChats });
    await patchWorkspace(
      { action: 'set_chat_triage', chatId, triage },
      `Moved to ${triage.replace('_', ' ')}`
    );
  };

  const handleQuickReplyDraft = async (chat: ClawChat) => {
    if (!quickDraftText.trim()) return;
    setBusyAction(`draft-${chat.id}`);
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: `Draft a WhatsApp message to ${chat.name} (${chat.phone}): ${quickDraftText.trim()}`,
          source: 'web_agent',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to queue draft');
      if (data.state) setWorkspace(data.state);
      else await fetchWorkspace();
      showToast(`Draft queued for ${chat.name} in Approval Queue`, 'success');
      setQuickDraftText('');
      setQuickDraftChatId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Draft failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendAgentPrompt = async (promptText?: string) => {
    const text = (promptText ?? agentInput).trim();
    if (!text || agentSending) return;
    setAgentInput('');
    setAgentSending(true);

    // Optimistic append
    const nowIso = new Date().toISOString();
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            agentHistory: [
              ...prev.agentHistory,
              { role: 'user', text, time: nowIso },
            ],
          }
        : prev
    );

    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, source: 'web_agent' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Agent error (${res.status})`);

      if (data.createdApproval) {
        const d: ApprovalDraft = data.createdApproval;
        setAgentReceipts((prev) => [
          {
            id: d.id,
            targetName: d.targetName,
            targetPhone: d.targetPhone,
            message: d.message,
            status: d.status,
          },
          ...prev,
        ]);
      }

      if (data.state) {
        setWorkspace(data.state);
      } else {
        await fetchWorkspace();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Agent request failed', 'error');
      await fetchWorkspace();
    } finally {
      setAgentSending(false);
    }
  };

  const handleResolveApproval = async (
    draft: ApprovalDraft,
    decision: 'approve' | 'reject'
  ) => {
    setBusyAction(`approval-${draft.id}`);
    const editedMessage = (draftEdits[draft.id] ?? draft.message).trim();
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resolve_approval',
          id: draft.id,
          decision,
          message: editedMessage,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.workspace) {
        setWorkspace(data.workspace);
      } else {
        await fetchWorkspace();
      }
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || 'Could not complete approval action');
      }
      showToast(
        decision === 'approve'
          ? `Sent to ${draft.targetName} on WhatsApp!`
          : `Draft for ${draft.targetName} rejected`,
        decision === 'approve' ? 'success' : 'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval action failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !missionForm.title.trim() || !missionForm.goal.trim()) return;
    await patchWorkspace(
      {
        action: 'create_mission',
        mission: {
          title: missionForm.title.trim(),
          goal: missionForm.goal.trim(),
          targetName: missionForm.targetName.trim() || 'Contact',
          targetPhone: missionForm.targetPhone.trim(),
          deadlineIst: missionForm.deadlineIst.trim() || 'End of Week IST',
          requireApproval: missionForm.requireApproval,
          checkInIntervalHours: Math.max(1, Number(missionForm.checkInIntervalHours) || 24),
        },
      },
      'Autonomous mission created'
    );
    setMissionForm({
      title: '',
      goal: '',
      targetName: '',
      targetPhone: '',
      deadlineIst: 'Tomorrow 6:00 PM IST',
      checkInIntervalHours: 24,
      requireApproval: true,
    });
    setShowMissionForm(false);
  };

  const handleUpdateMissionStatus = async (
    missionId: string,
    status: ClawMission['status']
  ) => {
    if (!workspace) return;
    await patchWorkspace(
      {
        action: 'update_mission',
        id: missionId,
        status,
        logNote: `Status changed to ${status}.`,
      },
      `Mission marked ${status}`
    );
  };

  const handleDeleteMission = async (missionId: string) => {
    if (!workspace) return;
    await patchWorkspace({ action: 'delete_mission', id: missionId }, 'Mission deleted');
  };

  const handleCreateAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !autoForm.name.trim()) return;
    await patchWorkspace(
      {
        action: 'save_automation',
        automation: {
          name: autoForm.name.trim(),
          description: autoForm.description.trim() || 'Scheduled IST executive automation',
          scheduleTimeIst: autoForm.scheduleTimeIst || '09:30',
          days: autoForm.days.length > 0 ? autoForm.days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          type: autoForm.type,
          targetPhones: autoForm.targetPhones
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          prompt: autoForm.prompt.trim() || autoForm.name.trim(),
          active: true,
        },
      },
      'Scheduled automation created'
    );
    setAutoForm({
      name: '',
      description: '',
      scheduleTimeIst: '09:30',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      type: 'custom_prompt',
      targetPhones: workspace.settings.ownerPhone,
      prompt: '',
    });
    setShowAutoForm(false);
  };

  const handleToggleAutomation = async (autoId: string) => {
    if (!workspace) return;
    await patchWorkspace({ action: 'toggle_automation', id: autoId });
  };

  const handleDeleteAutomation = async (autoId: string) => {
    if (!workspace) return;
    await patchWorkspace(
      { action: 'delete_automation', id: autoId },
      'Automation deleted'
    );
  };

  const handleRunAutomationNow = async (auto: ClawAutomation) => {
    setBusyAction(`auto-${auto.id}`);
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: auto.prompt || auto.name,
          source: 'automation',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to run automation');
      if (data.state) setWorkspace(data.state);
      else await fetchWorkspace();
      showToast(`Executed "${auto.name}"`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Run failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddWiki = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !wikiForm.title.trim() || !wikiForm.content.trim()) return;
    await patchWorkspace(
      {
        action: 'add_wiki',
        entry: {
          title: wikiForm.title.trim(),
          category: wikiForm.category,
          content: wikiForm.content.trim(),
          url: wikiForm.url.trim() || undefined,
          tags: wikiForm.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
      },
      'Saved to Personal Wiki'
    );
    setWikiForm({ title: '', category: 'SOP', content: '', url: '', tags: '' });
    setShowWikiForm(false);
  };

  const handleDeleteWiki = async (entryId: string) => {
    if (!workspace) return;
    await patchWorkspace({ action: 'delete_wiki', id: entryId }, 'Wiki entry removed');
  };

  const handleToggleSkill = async (skill: SkillItem) => {
    if (!workspace) return;
    const isEnabled = workspace.enabledSkillIds.includes(skill.id);
    const nextIds = isEnabled
      ? workspace.enabledSkillIds.filter((id) => id !== skill.id)
      : [...workspace.enabledSkillIds, skill.id];
    setWorkspace({ ...workspace, enabledSkillIds: nextIds });
    try {
      const res = await fetch('/api/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle',
          skillId: skill.id,
          enabled: !isEnabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to toggle skill');
      if (Array.isArray(data.enabledSkillIds)) {
        setWorkspace((prev) =>
          prev ? { ...prev, enabledSkillIds: data.enabledSkillIds } : prev
        );
      }
      showToast(
        isEnabled ? `Disabled ${skill.name}` : `Enabled ${skill.name} on QuantumClaw`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle skill', 'error');
      await fetchWorkspace();
    }
  };

  const handleOpenSkillViewer = async (skill: SkillItem) => {
    const cached = workspace?.savedSkills?.[skill.id];
    setSkillModal({
      skill,
      content: cached?.content || skill.content || '',
      fetchedAt: cached?.fetchedAt,
      loading: !cached?.content,
    });

    if (cached?.content) return;

    try {
      const res = await fetch('/api/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'fetch_and_save',
          skillId: skill.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not fetch SKILL.md');
      const content = data.content || '# SKILL.md\nNo content returned.';
      const fetchedAt = data.fetchedAt || new Date().toISOString();
      setSkillModal({ skill, content, fetchedAt, loading: false });
      await fetchWorkspace();
      showToast(`Saved full SKILL.md for ${skill.name}`, 'success');
    } catch (err) {
      setSkillModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : 'Failed to fetch SKILL.md',
            }
          : null
      );
    }
  };

  const handleBridgeAction = async (action: 'sync' | 'reset') => {
    setBusyAction(`bridge-${action}`);
    try {
      const res = await fetch('/api/wa-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: action === 'reset' ? 'reset-session' : 'sync-chats',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Bridge ${action} failed`);
      await fetchWaStatus();
      await fetchWorkspace();
      if (action === 'reset') {
        setQrTimestamp(Date.now());
        setQrLoadError(false);
        showToast('Session reset — fresh QR code generating...', 'info');
      } else {
        showToast('WhatsApp chats synced!', 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bridge action failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleChatPermission = async (chatId: string, permission: ChatPermission) => {
    if (!workspace) return;
    const nextChats = workspace.chats.map((c) =>
      c.id === chatId ? { ...c, permission } : c
    );
    setWorkspace({ ...workspace, chats: nextChats });
    await patchWorkspace(
      { action: 'set_chat_permission', chatId, permission },
      `Privacy set to ${permission.replace('_', ' ')}`
    );
  };

  const handleSaveSettings = async () => {
    if (!settingsDraft) return;
    setBusyAction('save_settings');
    await patchWorkspace(
      { action: 'update_settings', settings: settingsDraft },
      'Settings saved'
    );
    setBusyAction(null);
  };

  const handleAddAuthorizedPhone = () => {
    if (!settingsDraft || !newAuthMember.phone.trim() || !newAuthMember.name.trim()) return;
    setSettingsDraft({
      ...settingsDraft,
      authorizedPhones: [
        ...settingsDraft.authorizedPhones,
        {
          name: newAuthMember.name.trim(),
          phone: newAuthMember.phone.trim(),
          role: newAuthMember.role,
        },
      ],
    });
    setNewAuthMember({ name: '', phone: '', role: 'Team' });
  };

  const handleRemoveAuthorizedPhone = (phone: string) => {
    if (!settingsDraft) return;
    setSettingsDraft({
      ...settingsDraft,
      authorizedPhones: settingsDraft.authorizedPhones.filter((p) => p.phone !== phone),
    });
  };

  const navItems: {
    id: SectionId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number | string;
    badgeTone?: 'emerald' | 'amber' | 'rose' | 'slate';
  }[] = [
    {
      id: 'overview',
      label: 'Overview & Radar',
      icon: LayoutDashboard,
      badge: needsYouChats.length > 0 ? needsYouChats.length : undefined,
      badgeTone: 'rose',
    },
    { id: 'agent', label: 'Agent Chat', icon: Bot },
    {
      id: 'approvals',
      label: 'Approval Queue',
      icon: ShieldCheck,
      badge: pendingApprovals.length > 0 ? pendingApprovals.length : undefined,
      badgeTone: 'amber',
    },
    {
      id: 'missions',
      label: 'Missions & Auto',
      icon: Target,
      badge: activeMissionsCount > 0 ? activeMissionsCount : undefined,
      badgeTone: 'emerald',
    },
    {
      id: 'wiki',
      label: 'Personal Wiki',
      icon: BookOpen,
      badge: workspace?.wiki?.length || undefined,
      badgeTone: 'slate',
    },
    {
      id: 'skills',
      label: 'Skills Market',
      icon: Sparkles,
      badge:
        workspace?.enabledSkillIds?.length
          ? `${workspace.enabledSkillIds.length} on`
          : '1,010+',
      badgeTone: workspace?.enabledSkillIds?.length ? 'emerald' : 'slate',
    },
    { id: 'settings', label: 'WhatsApp & Privacy', icon: Settings },
  ];

  const sectionMeta: Record<SectionId, { title: string; subtitle: string }> = {
    overview: {
      title: 'Overview & Commitment Radar',
      subtitle: 'Real-time WhatsApp triage, commitments, and executive KPIs',
    },
    agent: {
      title: 'QuantumClaw Agent Playground',
      subtitle: 'Direct executive chat wired to your WhatsApp history, Wiki & Skills',
    },
    approvals: {
      title: 'Approval Queue & Safety Guardrail',
      subtitle: 'Review, edit, and approve outbound WhatsApp drafts before sending',
    },
    missions: {
      title: 'Missions & IST Automations',
      subtitle: 'Multi-day autonomous follow-ups and recurring executive briefings',
    },
    wiki: {
      title: 'Personal Wiki & Knowledge Base',
      subtitle: 'SOPs, pricing, notes, and links injected into every AI response',
    },
    skills: {
      title: 'Open-Source Skills Marketplace',
      subtitle: '1,010+ curated skills from aitmpl.com — 1-click enable onto QuantumClaw',
    },
    settings: {
      title: 'WhatsApp Link, Privacy Firewall & Settings',
      subtitle: 'QR pairing, per-chat permissions, guardrails, and AI provider keys',
    },
  };

  const normalizedCategories = useMemo(() => {
    return skillsData.categories.map((c) =>
      typeof c === 'string' ? { name: c, count: 0 } : c
    );
  }, [skillsData.categories]);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#f8fafc] text-slate-900">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Dark-Obsidian Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[264px] shrink-0 flex-col bg-[#0b1117] text-slate-200 border-r border-white/10 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="flex items-center justify-between px-5 py-5 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 via-teal-500 to-violet-600 shadow-lg shadow-emerald-500/20">
              <Zap className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[15px] font-semibold tracking-tight text-white">
                  {workspace?.settings.brandName || 'QuantumClaw'}
                </span>
              </div>
              <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-emerald-400/90">
                Executive AI OS
              </p>
            </div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live WhatsApp Status Strip */}
        <div className="px-4 pt-4 pb-2">
          <button
            onClick={() => {
              setActiveSection('settings');
              setMobileMenuOpen(false);
            }}
            className="w-full flex items-center justify-between rounded-xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.08] px-3.5 py-2.5 text-left transition"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                  waStatus.connected
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                    : waStatus.hasQr
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-slate-500'
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-white truncate">
                  {waStatus.connected
                    ? 'WhatsApp Connected'
                    : waStatus.hasQr
                    ? 'Scan QR to Pair'
                    : 'Bridge Offline'}
                </p>
                <p className="text-[11px] text-slate-400 truncate">
                  {waStatus.phone || workspace?.settings.ownerPhone || 'Tap to configure'}
                </p>
              </div>
            </div>
            <ChevronRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="sidebar-scroll flex-1 overflow-y-auto px-3 py-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`group flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-gradient-to-r from-emerald-500/20 to-violet-500/15 text-white border border-emerald-500/30 shadow-sm'
                    : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active
                        ? 'text-emerald-400'
                        : 'text-slate-400 group-hover:text-slate-200'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      item.badgeTone === 'rose'
                        ? 'bg-rose-500/20 text-rose-300'
                        : item.badgeTone === 'amber'
                        ? 'bg-amber-500/20 text-amber-300'
                        : item.badgeTone === 'emerald'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Guardrail & Owner Card */}
        <div className="border-t border-white/10 p-4 space-y-3">
          <div className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 border border-white/[0.07]">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`h-4 w-4 ${
                  workspace?.settings.approvalFirstMode !== false
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}
              />
              <span className="text-xs font-medium text-slate-300">
                Approval-First
              </span>
            </div>
            <span
              className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                workspace?.settings.approvalFirstMode !== false
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {workspace?.settings.approvalFirstMode !== false ? 'SAFE ON' : 'AUTO'}
            </span>
          </div>

          <div className="flex items-center justify-between px-1">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {workspace?.settings.ownerName || 'Executive Owner'}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                Prefix: {workspace?.settings.commandPrefix || '/qclaw'}
              </p>
            </div>
            <button
              onClick={() => handleBridgeAction('sync')}
              disabled={busyAction === 'bridge-sync'}
              title="Sync WhatsApp Chats"
              className="rounded-lg bg-white/[0.06] p-2 text-slate-300 hover:bg-white/[0.12] hover:text-white transition disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  busyAction === 'bridge-sync' ? 'animate-spin' : ''
                }`}
              />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Warm-Light Workspace */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Bar */}
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 backdrop-blur-md px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 truncate">
                {sectionMeta[activeSection].title}
              </h1>
              <p className="text-xs text-slate-500 truncate hidden sm:block">
                {sectionMeta[activeSection].subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={handleSendMorningBriefing}
              disabled={busyAction === 'morning_briefing'}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-emerald-600/20 hover:from-emerald-500 hover:to-teal-500 transition disabled:opacity-60"
            >
              <Zap
                className={`h-3.5 w-3.5 ${
                  busyAction === 'morning_briefing' ? 'animate-pulse' : ''
                }`}
              />
              <span className="hidden sm:inline">
                {busyAction === 'morning_briefing'
                  ? 'Sending Briefing...'
                  : 'Send Morning Briefing Now'}
              </span>
              <span className="sm:hidden">Briefing</span>
            </button>

            <button
              onClick={() => {
                fetchWorkspace();
                fetchWaStatus();
              }}
              title="Refresh workspace"
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Content Canvas */}
        <main className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
          {loadingWorkspace && !workspace ? (
            <div className="flex h-64 items-center justify-center">
              <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-xs">
                <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
                <span className="text-sm font-medium text-slate-600">
                  Loading QuantumClaw Executive OS...
                </span>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-7xl space-y-6">
              {/* ============================================================
                  1. OVERVIEW & COMMITMENT RADAR
              ============================================================ */}
              {activeSection === 'overview' && (
                <>
                  {/* 4 KPI Cards */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div
                      onClick={() => setActiveSection('settings')}
                      className="cursor-pointer rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs hover:border-emerald-300 hover:shadow-md transition"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-500">
                          WhatsApp Status
                        </span>
                        <div
                          className={`rounded-xl p-2 ${
                            waStatus.connected
                              ? 'bg-emerald-50 text-emerald-600'
                              : 'bg-amber-50 text-amber-600'
                          }`}
                        >
                          {waStatus.connected ? (
                            <Wifi className="h-4 w-4" />
                          ) : (
                            <WifiOff className="h-4 w-4" />
                          )}
                        </div>
                      </div>
                      <p className="mt-3 text-xl font-bold tracking-tight text-slate-900">
                        {waStatus.connected
                          ? 'Connected'
                          : waStatus.hasQr
                          ? 'QR Pending'
                          : 'Disconnected'}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {visibleChats.length} active chats synced
                      </p>
                    </div>

                    <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-500">
                          Needs You
                        </span>
                        <div className="rounded-xl bg-rose-50 p-2 text-rose-600">
                          <AlertCircle className="h-4 w-4" />
                        </div>
                      </div>
                      <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                        {needsYouChats.length}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {waitingChats.length} waiting on others · {laterChats.length} later
                      </p>
                    </div>

                    <div
                      onClick={() => setActiveSection('approvals')}
                      className="cursor-pointer rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs hover:border-amber-300 hover:shadow-md transition"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-500">
                          Pending Approvals
                        </span>
                        <div className="rounded-xl bg-amber-50 p-2 text-amber-600">
                          <ShieldCheck className="h-4 w-4" />
                        </div>
                      </div>
                      <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                        {pendingApprovals.length}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {workspace?.settings.approvalFirstMode !== false
                          ? 'Approval-First guardrail active'
                          : 'Auto-send enabled'}
                      </p>
                    </div>

                    <div
                      onClick={() => setActiveSection('skills')}
                      className="cursor-pointer rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs hover:border-violet-300 hover:shadow-md transition"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-500">
                          Active Skills
                        </span>
                        <div className="rounded-xl bg-violet-50 p-2 text-violet-600">
                          <Sparkles className="h-4 w-4" />
                        </div>
                      </div>
                      <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                        {workspace?.enabledSkillIds.length || 0}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        From 1,010+ open-source skills
                      </p>
                    </div>
                  </div>

                  {/* 3-Column Commitment Triage Board */}
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        Commitment Radar — Triage Board
                      </h2>
                      <p className="text-xs text-slate-500">
                        Move conversations with 1 click or queue an Approval-First WhatsApp draft
                      </p>
                    </div>
                    <button
                      onClick={() => handleBridgeAction('sync')}
                      disabled={busyAction === 'bridge-sync'}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          busyAction === 'bridge-sync' ? 'animate-spin' : ''
                        }`}
                      />
                      Sync Chats
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                    {(
                      [
                        {
                          key: 'needs_you' as TriageBucket,
                          title: 'Needs You',
                          dot: 'bg-rose-500',
                          badge: 'bg-rose-50 text-rose-700 border-rose-200',
                          items: needsYouChats,
                          emptyText: 'Inbox zero! Nobody is urgently waiting on you.',
                        },
                        {
                          key: 'waiting' as TriageBucket,
                          title: 'Waiting',
                          dot: 'bg-amber-500',
                          badge: 'bg-amber-50 text-amber-700 border-amber-200',
                          items: waitingChats,
                          emptyText: 'No pending replies from clients or vendors.',
                        },
                        {
                          key: 'later' as TriageBucket,
                          title: 'Later',
                          dot: 'bg-slate-400',
                          badge: 'bg-slate-100 text-slate-700 border-slate-200',
                          items: laterChats,
                          emptyText: 'Snoozed or low-priority chats appear here.',
                        },
                      ] as const
                    ).map((col) => (
                      <div
                        key={col.key}
                        className="flex flex-col rounded-2xl border border-slate-200/90 bg-slate-100/60 p-3.5 min-h-[420px]"
                      >
                        <div className="flex items-center justify-between px-1 pb-3">
                          <div className="flex items-center gap-2">
                            <span className={`h-2.5 w-2.5 rounded-full ${col.dot}`} />
                            <h3 className="text-sm font-semibold text-slate-800">
                              {col.title}
                            </h3>
                          </div>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${col.badge}`}
                          >
                            {col.items.length}
                          </span>
                        </div>

                        <div className="space-y-3 flex-1 overflow-y-auto max-h-[540px] pr-0.5">
                          {col.items.length === 0 ? (
                            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300/80 bg-white/70 p-6 text-center">
                              <MessageSquare className="h-6 w-6 text-slate-300 mb-2" />
                              <p className="text-xs text-slate-500">{col.emptyText}</p>
                              {visibleChats.length === 0 && col.key === 'needs_you' && (
                                <button
                                  onClick={() => setActiveSection('settings')}
                                  className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700"
                                >
                                  Pair WhatsApp & Sync <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ) : (
                            col.items.map((chat) => (
                              <div
                                key={chat.id}
                                className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs hover:border-slate-300 transition space-y-2.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <p className="text-sm font-semibold text-slate-900 truncate">
                                        {chat.name}
                                      </p>
                                      {chat.isGroup && (
                                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                          Group
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-slate-400">
                                      {chat.phone}
                                    </p>
                                  </div>
                                  <span className="text-[11px] text-slate-400 shrink-0">
                                    {formatRelativeTime(chat.lastTimestamp)}
                                  </span>
                                </div>

                                {chat.commitmentNote && (
                                  <div className="rounded-lg bg-violet-50 border border-violet-100 px-2.5 py-1.5 text-[11px] font-medium text-violet-700">
                                    Commitment: {chat.commitmentNote}
                                  </div>
                                )}

                                <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                                  <span className="font-medium text-slate-400 mr-1">
                                    {chat.lastDirection === 'inbound' ? '←' : '→'}
                                  </span>
                                  {chat.lastMessage || 'No message preview'}
                                </p>

                                {/* 1-click Move & Quick Reply */}
                                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
                                  <div className="flex items-center gap-1">
                                    {(['needs_you', 'waiting', 'later'] as TriageBucket[])
                                      .filter((b) => b !== chat.triage)
                                      .map((targetBucket) => (
                                        <button
                                          key={targetBucket}
                                          onClick={() =>
                                            handleMoveTriage(chat.id, targetBucket)
                                          }
                                          className="rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1 text-[10px] font-medium text-slate-700 transition"
                                        >
                                          → {targetBucket.replace('_', ' ')}
                                        </button>
                                      ))}
                                  </div>

                                  <button
                                    onClick={() => {
                                      setQuickDraftChatId(
                                        quickDraftChatId === chat.id ? null : chat.id
                                      );
                                      setQuickDraftText('');
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 transition"
                                  >
                                    <Send className="h-3 w-3" />
                                    Draft
                                  </button>
                                </div>

                                {quickDraftChatId === chat.id && (
                                  <div className="pt-2 space-y-2">
                                    <textarea
                                      rows={2}
                                      value={quickDraftText}
                                      onChange={(e) => setQuickDraftText(e.target.value)}
                                      placeholder={`Draft WhatsApp reply to ${chat.name}...`}
                                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none"
                                    />
                                    <div className="flex justify-end gap-1.5">
                                      <button
                                        onClick={() => setQuickDraftChatId(null)}
                                        className="rounded-lg px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-100"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        onClick={() => handleQuickReplyDraft(chat)}
                                        disabled={
                                          !quickDraftText.trim() ||
                                          busyAction === `draft-${chat.id}`
                                        }
                                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                                      >
                                        Queue for Approval
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* ============================================================
                  2. AGENT CHAT (LIVE PLAYGROUND)
              ============================================================ */}
              {activeSection === 'agent' && (
                <div className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xs h-[calc(100vh-148px)] min-h-[520px] overflow-hidden">
                  {/* Context Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-violet-600 text-white">
                        <Bot className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          QuantumClaw Executive Agent
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Provider: <span className="font-medium uppercase">{workspace?.settings.aiProvider || 'auto'}</span> ·{' '}
                          {workspace?.wiki.length || 0} Wiki docs ·{' '}
                          {workspace?.enabledSkillIds.length || 0} active skills
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => fetchWorkspace()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Refresh
                    </button>
                  </div>

                  {/* Message Stream */}
                  <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#f8fafc]/60">
                    {(!workspace?.agentHistory || workspace.agentHistory.length === 0) && (
                      <div className="mx-auto max-w-lg py-10 text-center space-y-3">
                        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                          <Sparkles className="h-6 w-6" />
                        </div>
                        <h3 className="text-base font-semibold text-slate-900">
                          Ask QuantumClaw anything
                        </h3>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Request a morning briefing, check who is waiting on you, save SOPs to your Personal Wiki, or draft WhatsApp follow-ups protected by Approval-First guardrails.
                        </p>
                      </div>
                    )}

                    {(workspace?.agentHistory || []).map((msg, idx) => (
                      <div
                        key={`${msg.time}-${idx}`}
                        className={`flex ${
                          msg.role === 'user' ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        <div
                          className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                            msg.role === 'user'
                              ? 'bg-[#0b1117] text-white rounded-br-sm'
                              : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                          }`}
                        >
                          <p>{msg.text}</p>
                          <p
                            className={`mt-1.5 text-[10px] ${
                              msg.role === 'user' ? 'text-slate-400' : 'text-slate-400'
                            }`}
                          >
                            {formatRelativeTime(msg.time)}
                          </p>
                        </div>
                      </div>
                    ))}

                    {/* Live Approval Receipts */}
                    {agentReceipts.length > 0 && (
                      <div className="space-y-2 pt-2">
                        {agentReceipts.slice(0, 3).map((rec) => (
                          <div
                            key={rec.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <ShieldCheck className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-emerald-900">
                                  Approval Receipt Created → {rec.targetName} ({rec.targetPhone})
                                </p>
                                <p className="text-xs text-emerald-800/90 truncate max-w-xl">
                                  “{rec.message}”
                                </p>
                              </div>
                            </div>
                            <button
                              onClick={() => setActiveSection('approvals')}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                            >
                              Review & Send <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {agentSending && (
                      <div className="flex justify-start">
                        <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-500">
                          <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                          QuantumClaw is thinking...
                        </div>
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Quick Prompt Chips & Composer */}
                  <div className="border-t border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap gap-2">
                      {QUICK_PROMPTS.map((chip) => (
                        <button
                          key={chip}
                          onClick={() => handleSendAgentPrompt(chip)}
                          disabled={agentSending}
                          className="rounded-full border border-slate-200 bg-slate-50 hover:border-emerald-300 hover:bg-emerald-50/70 px-3 py-1 text-xs font-medium text-slate-700 hover:text-emerald-800 transition"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSendAgentPrompt();
                      }}
                      className="flex items-center gap-2.5"
                    >
                      <input
                        type="text"
                        value={agentInput}
                        onChange={(e) => setAgentInput(e.target.value)}
                        placeholder="Ask QuantumClaw to brief you, search your wiki, or draft a WhatsApp message..."
                        className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!agentInput.trim() || agentSending}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0b1117] px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition disabled:opacity-50"
                      >
                        <Send className="h-4 w-4" />
                        Send
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {/* ============================================================
                  3. APPROVAL QUEUE (SAFETY GUARDRAIL)
              ============================================================ */}
              {activeSection === 'approvals' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 px-5 py-4">
                    <div className="flex items-center gap-3">
                      <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-emerald-950">
                          Perisclaw Safety Guardrail:{' '}
                          {workspace?.settings.approvalFirstMode !== false
                            ? 'Approval-First Mode Active'
                            : 'Auto-Send Enabled'}
                        </p>
                        <p className="text-xs text-emerald-800/90">
                          Edit any drafted message below before approving. Nothing leaves your WhatsApp until you click Approve & Send.
                        </p>
                      </div>
                    </div>
                    <div className="flex rounded-xl border border-slate-200 bg-white p-1">
                      <button
                        onClick={() => setApprovalTab('pending')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          approvalTab === 'pending'
                            ? 'bg-[#0b1117] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Pending ({pendingApprovals.length})
                      </button>
                      <button
                        onClick={() => setApprovalTab('history')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          approvalTab === 'history'
                            ? 'bg-[#0b1117] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        History ({historyApprovals.length})
                      </button>
                    </div>
                  </div>

                  {approvalTab === 'pending' ? (
                    pendingApprovals.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
                        <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500/70 mb-3" />
                        <h3 className="text-sm font-semibold text-slate-900">
                          No pending WhatsApp drafts
                        </h3>
                        <p className="mt-1 text-xs text-slate-500">
                          When QuantumClaw or an Autonomous Mission drafts a message, it appears here for your 1-click sign-off.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {pendingApprovals.map((draft) => (
                          <div
                            key={draft.id}
                            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <h3 className="text-sm font-semibold text-slate-900">
                                    {draft.targetName}
                                  </h3>
                                  <span className="text-xs text-slate-500">
                                    {draft.targetPhone}
                                  </span>
                                  <span className="rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-violet-700">
                                    {draft.source.replace('_', ' ')}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-xs text-slate-500">
                                  Reason: {draft.reason}
                                </p>
                              </div>
                              <span className="text-xs text-slate-400">
                                {formatRelativeTime(draft.createdAt)}
                              </span>
                            </div>

                            <textarea
                              rows={3}
                              value={draftEdits[draft.id] ?? draft.message}
                              onChange={(e) =>
                                setDraftEdits((prev) => ({
                                  ...prev,
                                  [draft.id]: e.target.value,
                                }))
                              }
                              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none"
                            />

                            <div className="flex flex-wrap items-center justify-end gap-2.5">
                              <button
                                onClick={() => handleResolveApproval(draft, 'reject')}
                                disabled={busyAction === `approval-${draft.id}`}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition disabled:opacity-50"
                              >
                                <X className="h-3.5 w-3.5" />
                                Reject
                              </button>
                              <button
                                onClick={() => handleResolveApproval(draft, 'approve')}
                                disabled={busyAction === `approval-${draft.id}`}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-500 transition disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" />
                                {busyAction === `approval-${draft.id}`
                                  ? 'Sending...'
                                  : 'Approve & Send on WhatsApp'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : historyApprovals.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
                      No resolved drafts yet.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {historyApprovals.map((draft) => (
                        <div
                          key={draft.id}
                          className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {draft.targetName}
                              </span>
                              <span className="text-xs text-slate-400">
                                {draft.targetPhone}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  draft.status === 'approved_sent'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : draft.status === 'failed'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {draft.status.replace('_', ' ')}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600">{draft.message}</p>
                            {draft.error && (
                              <p className="text-xs text-rose-600">Error: {draft.error}</p>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatRelativeTime(draft.resolvedAt || draft.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ============================================================
                  4. MISSIONS & AUTOMATIONS
              ============================================================ */}
              {activeSection === 'missions' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex rounded-xl border border-slate-200 bg-white p-1">
                      <button
                        onClick={() => setMissionTab('missions')}
                        className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                          missionTab === 'missions'
                            ? 'bg-[#0b1117] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Autonomous Missions ({workspace?.missions.length || 0})
                      </button>
                      <button
                        onClick={() => setMissionTab('automations')}
                        className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                          missionTab === 'automations'
                            ? 'bg-[#0b1117] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Scheduled IST Automations ({workspace?.automations.length || 0})
                      </button>
                    </div>

                    {missionTab === 'missions' ? (
                      <button
                        onClick={() => setShowMissionForm((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New Mission
                      </button>
                    ) : (
                      <button
                        onClick={() => setShowAutoForm((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-500 transition"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New IST Automation
                      </button>
                    )}
                  </div>

                  {/* Create Mission Form */}
                  {missionTab === 'missions' && showMissionForm && (
                    <form
                      onSubmit={handleCreateMission}
                      className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs space-y-4"
                    >
                      <h3 className="text-sm font-semibold text-slate-900">
                        Create Multi-Day Autonomous Mission
                      </h3>
                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                        <input
                          required
                          placeholder="Mission Title (e.g. Vendor Proposal Sign-Off)"
                          value={missionForm.title}
                          onChange={(e) =>
                            setMissionForm({ ...missionForm, title: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                        <input
                          placeholder="Target Contact Name"
                          value={missionForm.targetName}
                          onChange={(e) =>
                            setMissionForm({ ...missionForm, targetName: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                        <input
                          placeholder="Target WhatsApp Phone (e.g. 919876543210)"
                          value={missionForm.targetPhone}
                          onChange={(e) =>
                            setMissionForm({
                              ...missionForm,
                              targetPhone: e.target.value,
                            })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                        <input
                          placeholder="Deadline (IST)"
                          value={missionForm.deadlineIst}
                          onChange={(e) =>
                            setMissionForm({
                              ...missionForm,
                              deadlineIst: e.target.value,
                            })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <textarea
                        required
                        rows={2}
                        placeholder="Mission Goal & Guardrails (what QuantumClaw should follow up on and when to escalate)"
                        value={missionForm.goal}
                        onChange={(e) =>
                          setMissionForm({ ...missionForm, goal: e.target.value })
                        }
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4">
                          <label className="flex items-center gap-2 text-xs text-slate-700">
                            Check-in every
                            <input
                              type="number"
                              min={1}
                              max={168}
                              value={missionForm.checkInIntervalHours}
                              onChange={(e) =>
                                setMissionForm({
                                  ...missionForm,
                                  checkInIntervalHours: Number(e.target.value),
                                })
                              }
                              className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                            />
                            hours
                          </label>
                          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={missionForm.requireApproval}
                              onChange={(e) =>
                                setMissionForm({
                                  ...missionForm,
                                  requireApproval: e.target.checked,
                                })
                              }
                              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                            />
                            Require Approval before sending
                          </label>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setShowMissionForm(false)}
                            className="rounded-xl px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                          >
                            Launch Mission
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* Missions List */}
                  {missionTab === 'missions' && (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {(workspace?.missions || []).map((mission) => (
                        <div
                          key={mission.id}
                          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-sm font-semibold text-slate-900">
                                  {mission.title}
                                </h3>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${getMissionStatusClass(
                                    mission.status
                                  )}`}
                                >
                                  {mission.status.replace('_', ' ')}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-slate-500">
                                Target: <span className="font-medium text-slate-700">{mission.targetName}</span>{' '}
                                {mission.targetPhone ? `(${mission.targetPhone})` : '(No phone set)'}
                              </p>
                            </div>
                            <button
                              onClick={() => handleDeleteMission(mission.id)}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="Delete mission"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>

                          <p className="text-xs text-slate-600 leading-relaxed">
                            {mission.goal}
                          </p>

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5" />
                              Every {mission.checkInIntervalHours}h
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5" />
                              Due: {mission.deadlineIst}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                              {mission.requireApproval ? 'Approval Required' : 'Autonomous'}
                            </span>
                          </div>

                          {mission.log.length > 0 && (
                            <div className="rounded-xl bg-slate-50 border border-slate-100 p-2.5 text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-700">Latest log: </span>
                              {mission.log[mission.log.length - 1].note}
                            </div>
                          )}

                          <div className="flex items-center gap-2 pt-1">
                            {mission.status === 'paused' ? (
                              <button
                                onClick={() =>
                                  handleUpdateMissionStatus(mission.id, 'active')
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-700"
                              >
                                <Play className="h-3 w-3" />
                                Activate
                              </button>
                            ) : (
                              <button
                                onClick={() =>
                                  handleUpdateMissionStatus(mission.id, 'paused')
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
                              >
                                <Pause className="h-3 w-3" />
                                Pause
                              </button>
                            )}
                            {mission.status !== 'completed' && (
                              <button
                                onClick={() =>
                                  handleUpdateMissionStatus(mission.id, 'completed')
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:bg-sky-50 hover:text-sky-700 px-3 py-1.5 text-xs font-medium text-slate-600"
                              >
                                <Check className="h-3 w-3" />
                                Complete
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Create Automation Form */}
                  {missionTab === 'automations' && showAutoForm && (
                    <form
                      onSubmit={handleCreateAutomation}
                      className="rounded-2xl border border-violet-200 bg-white p-5 shadow-xs space-y-4"
                    >
                      <h3 className="text-sm font-semibold text-slate-900">
                        Create Scheduled IST Automation
                      </h3>
                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                        <input
                          required
                          placeholder="Automation Name"
                          value={autoForm.name}
                          onChange={(e) =>
                            setAutoForm({ ...autoForm, name: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-violet-500 focus:outline-none"
                        />
                        <select
                          value={autoForm.type}
                          onChange={(e) =>
                            setAutoForm({
                              ...autoForm,
                              type: e.target.value as ClawAutomation['type'],
                            })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-violet-500 focus:outline-none"
                        >
                          <option value="morning_briefing">Morning Briefing</option>
                          <option value="commitment_digest">Commitment Digest</option>
                          <option value="team_checkin">Team Check-in</option>
                          <option value="custom_prompt">Custom Prompt</option>
                        </select>
                        <input
                          type="time"
                          value={autoForm.scheduleTimeIst}
                          onChange={(e) =>
                            setAutoForm({ ...autoForm, scheduleTimeIst: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-violet-500 focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-slate-600 mr-2">
                          Days (IST):
                        </span>
                        {WEEK_DAYS.map((day) => {
                          const selected = autoForm.days.includes(day);
                          return (
                            <button
                              key={day}
                              type="button"
                              onClick={() =>
                                setAutoForm({
                                  ...autoForm,
                                  days: selected
                                    ? autoForm.days.filter((d) => d !== day)
                                    : [...autoForm.days, day],
                                })
                              }
                              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                                selected
                                  ? 'bg-violet-600 text-white'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              {day}
                            </button>
                          );
                        })}
                      </div>

                      <input
                        placeholder="Target Phones (comma-separated, e.g. 919380815125)"
                        value={autoForm.targetPhones}
                        onChange={(e) =>
                          setAutoForm({ ...autoForm, targetPhones: e.target.value })
                        }
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-violet-500 focus:outline-none"
                      />

                      <textarea
                        rows={2}
                        placeholder="Prompt instructions for QuantumClaw..."
                        value={autoForm.prompt}
                        onChange={(e) =>
                          setAutoForm({ ...autoForm, prompt: e.target.value })
                        }
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-violet-500 focus:outline-none"
                      />

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAutoForm(false)}
                          className="rounded-xl px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
                        >
                          Save Automation
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Automations List */}
                  {missionTab === 'automations' && (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {(workspace?.automations || []).map((auto) => (
                        <div
                          key={auto.id}
                          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-slate-900">
                                {auto.name}
                              </h3>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {auto.description}
                              </p>
                            </div>
                            <button
                              onClick={() => handleToggleAutomation(auto.id)}
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                                auto.active ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                              aria-label="Toggle automation"
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                                  auto.active ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2.5 py-1 font-semibold text-violet-700">
                              <Clock className="h-3.5 w-3.5" />
                              {auto.scheduleTimeIst} IST
                            </span>
                            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-600">
                              {auto.days.join(', ')}
                            </span>
                          </div>

                          <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                            {auto.prompt}
                          </p>

                          <div className="flex items-center justify-between pt-1">
                            <span className="text-[11px] text-slate-400">
                              {auto.lastRunDateIst
                                ? `Last run: ${auto.lastRunDateIst}`
                                : 'Not run yet today'}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => handleRunAutomationNow(auto)}
                                disabled={busyAction === `auto-${auto.id}`}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                              >
                                <Play className="h-3 w-3" />
                                Run Now
                              </button>
                              <button
                                onClick={() => handleDeleteAutomation(auto.id)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ============================================================
                  5. PERSONAL WIKI & KNOWLEDGE
              ============================================================ */}
              {activeSection === 'wiki' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-[220px] max-w-md">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={wikiSearch}
                        onChange={(e) => setWikiSearch(e.target.value)}
                        placeholder="Search SOPs, pricing, notes, tags..."
                        className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                    <button
                      onClick={() => setShowWikiForm((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Knowledge
                    </button>
                  </div>

                  {/* Category Pills */}
                  <div className="flex flex-wrap gap-2">
                    {(['All', ...WIKI_CATEGORIES] as const).map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setWikiCategory(cat)}
                        className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                          wikiCategory === cat
                            ? 'bg-[#0b1117] text-white'
                            : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  {/* Add Wiki Entry Form */}
                  {showWikiForm && (
                    <form
                      onSubmit={handleAddWiki}
                      className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-xs space-y-3.5"
                    >
                      <h3 className="text-sm font-semibold text-slate-900">
                        Add to Personal Wiki (Auto-injected into QuantumClaw AI)
                      </h3>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <input
                          required
                          placeholder="Title (e.g. Q2 Pricing Tiers)"
                          value={wikiForm.title}
                          onChange={(e) =>
                            setWikiForm({ ...wikiForm, title: e.target.value })
                          }
                          className="sm:col-span-2 rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                        <select
                          value={wikiForm.category}
                          onChange={(e) =>
                            setWikiForm({
                              ...wikiForm,
                              category: e.target.value as WikiEntry['category'],
                            })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        >
                          {WIKI_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <textarea
                        required
                        rows={4}
                        placeholder="Write SOP details, pricing notes, client preferences, or voice note transcript..."
                        value={wikiForm.content}
                        onChange={(e) =>
                          setWikiForm({ ...wikiForm, content: e.target.value })
                        }
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-emerald-500 focus:outline-none"
                      />
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <input
                          placeholder="Reference URL (optional)"
                          value={wikiForm.url}
                          onChange={(e) =>
                            setWikiForm({ ...wikiForm, url: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                        <input
                          placeholder="Tags (comma-separated, e.g. pricing, sales, sop)"
                          value={wikiForm.tags}
                          onChange={(e) =>
                            setWikiForm({ ...wikiForm, tags: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowWikiForm(false)}
                          className="rounded-xl px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          Save Entry
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Wiki Cards */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {filteredWiki.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${getCategoryBadgeClass(
                                entry.category
                              )}`}
                            >
                              {entry.category}
                            </span>
                            <button
                              onClick={() => handleDeleteWiki(entry.id)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            {entry.title}
                          </h3>
                          <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                            {entry.content}
                          </p>
                          {entry.url && (
                            <a
                              href={entry.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700"
                            >
                              {entry.url} <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                          <div className="flex flex-wrap gap-1.5">
                            {entry.tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600"
                              >
                                <Tag className="h-2.5 w-2.5" />
                                {tag}
                              </span>
                            ))}
                          </div>
                          <span className="text-[11px] text-slate-400">
                            {formatRelativeTime(entry.createdAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ============================================================
                  6. SKILLS MARKETPLACE (1,010+ OPEN-SOURCE SKILLS)
              ============================================================ */}
              {activeSection === 'skills' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-[240px] max-w-lg">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={skillsSearch}
                        onChange={(e) => setSkillsSearch(e.target.value)}
                        placeholder="Search 1,010+ open-source skills (e.g. sales, research, memory, pdf)..."
                        className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm focus:border-violet-500 focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2.5">
                      <button
                        onClick={() => {
                          setShowEnabledOnly((v) => !v);
                          setSkillsPage(1);
                        }}
                        className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                          showEnabledOnly
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Enabled Only ({workspace?.enabledSkillIds.length || 0})
                      </button>
                      <span className="rounded-xl bg-violet-50 border border-violet-200 px-3 py-2 text-xs font-semibold text-violet-700">
                        {skillsData.total.toLocaleString()} skills
                      </span>
                    </div>
                  </div>

                  {/* Category Filter Pills */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    <button
                      onClick={() => {
                        setSkillsCategory('all');
                        setSkillsPage(1);
                      }}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        skillsCategory === 'all'
                          ? 'bg-[#0b1117] text-white'
                          : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      All Categories
                    </button>
                    {normalizedCategories.map((cat) => (
                      <button
                        key={cat.name}
                        onClick={() => {
                          setSkillsCategory(cat.name);
                          setSkillsPage(1);
                        }}
                        className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                          skillsCategory === cat.name
                            ? 'bg-violet-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {cat.name}
                        {cat.count > 0 ? ` (${cat.count})` : ''}
                      </button>
                    ))}
                  </div>

                  {/* Skills Grid */}
                  {skillsLoading ? (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div
                          key={i}
                          className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white p-5"
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {skillsData.skills.map((skill) => {
                        const enabled = workspace?.enabledSkillIds.includes(skill.id);
                        const hasSavedMd = Boolean(workspace?.savedSkills?.[skill.id]);
                        return (
                          <div
                            key={skill.id}
                            className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-xs transition ${
                              enabled
                                ? 'border-emerald-300 ring-1 ring-emerald-500/20'
                                : 'border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                                  {skill.category}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                  <Download className="h-3 w-3" />
                                  {skill.downloads.toLocaleString()}
                                </span>
                              </div>
                              <h3 className="text-sm font-semibold text-slate-900">
                                {skill.name}
                              </h3>
                              <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                                {skill.description}
                              </p>
                            </div>

                            <div className="mt-4 flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                              <button
                                onClick={() => handleOpenSkillViewer(skill)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-violet-600 hover:text-violet-700"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                {hasSavedMd ? 'View Saved SKILL.md' : 'Fetch & Save SKILL.md'}
                              </button>

                              <button
                                onClick={() => handleToggleSkill(skill)}
                                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                                  enabled
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {enabled ? 'Enabled' : 'Enable'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Pagination */}
                  <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
                    <span className="text-xs text-slate-500">
                      Page <span className="font-semibold text-slate-900">{skillsData.page}</span> of{' '}
                      <span className="font-semibold text-slate-900">{skillsData.totalPages}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={skillsPage <= 1}
                        onClick={() => setSkillsPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Prev
                      </button>
                      <button
                        disabled={skillsPage >= skillsData.totalPages}
                        onClick={() =>
                          setSkillsPage((p) => Math.min(skillsData.totalPages, p + 1))
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ============================================================
                  7. WHATSAPP LINK, PRIVACY & SETTINGS
              ============================================================ */}
              {activeSection === 'settings' && settingsDraft && (
                <div className="space-y-6">
                  {/* WhatsApp Pairing & QR Card */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <QrCode className="h-5 w-5 text-emerald-600" />
                          <h2 className="text-sm font-semibold text-slate-900">
                            WhatsApp Web Bridge
                          </h2>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            waStatus.connected
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {waStatus.connected ? 'Connected' : waStatus.status}
                        </span>
                      </div>

                      {waStatus.connected ? (
                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 text-center space-y-2">
                          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
                          <p className="text-sm font-semibold text-emerald-950">
                            WhatsApp Linked & Active
                          </p>
                          <p className="text-xs text-emerald-800">
                            {waStatus.name || settingsDraft.ownerName} ·{' '}
                            {waStatus.phone || settingsDraft.ownerPhone}
                          </p>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 p-5 text-center space-y-3">
                          {!qrLoadError ? (
                            <img
                              src={`/api/wa-bridge/qr?t=${qrTimestamp}`}
                              alt="WhatsApp Pairing QR Code"
                              onError={() => setQrLoadError(true)}
                              className="h-52 w-52 rounded-xl border border-slate-200 bg-white p-2 object-contain shadow-xs"
                            />
                          ) : (
                            <div className="flex h-52 w-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center">
                              <QrCode className="h-8 w-8 text-slate-300 mb-2" />
                              <p className="text-xs text-slate-500">
                                Waiting for fresh QR code from WhatsApp worker...
                              </p>
                            </div>
                          )}
                          <p className="text-[11px] text-slate-500">
                            Open WhatsApp → Linked Devices → Link a Device. Auto-refreshes every 6s.
                          </p>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2.5">
                        <button
                          onClick={() => handleBridgeAction('sync')}
                          disabled={busyAction === 'bridge-sync'}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              busyAction === 'bridge-sync' ? 'animate-spin' : ''
                            }`}
                          />
                          Sync Chats Now
                        </button>
                        <button
                          onClick={() => handleBridgeAction('reset')}
                          disabled={busyAction === 'bridge-reset'}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset Session (Fresh QR)
                        </button>
                      </div>
                    </div>

                    {/* Guardrails & Core Identity */}
                    <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-slate-900">
                          Safety Guardrails & Executive Profile
                        </h2>
                        <button
                          onClick={handleSaveSettings}
                          disabled={busyAction === 'save_settings'}
                          className="rounded-xl bg-[#0b1117] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {busyAction === 'save_settings' ? 'Saving...' : 'Save Settings'}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">
                            Brand Name
                          </label>
                          <input
                            value={settingsDraft.brandName}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                brandName: e.target.value,
                              })
                            }
                            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">
                            Command Prefix
                          </label>
                          <input
                            value={settingsDraft.commandPrefix}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                commandPrefix: e.target.value,
                              })
                            }
                            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">
                            Owner Name
                          </label>
                          <input
                            value={settingsDraft.ownerName}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                ownerName: e.target.value,
                              })
                            }
                            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">
                            Owner WhatsApp Phone
                          </label>
                          <input
                            value={settingsDraft.ownerPhone}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                ownerPhone: e.target.value,
                              })
                            }
                            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Toggles */}
                      <div className="space-y-3 pt-1">
                        <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 cursor-pointer">
                          <div>
                            <p className="text-xs font-semibold text-slate-900">
                              Approval-First Mode (Safety Guardrail)
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Queue all AI-drafted WhatsApp replies for manual approval before sending
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={settingsDraft.approvalFirstMode}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                approvalFirstMode: e.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </label>

                        <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 cursor-pointer">
                          <div>
                            <p className="text-xs font-semibold text-slate-900">
                              Exclude WhatsApp Groups
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Ignore group chats during triage and automated follow-ups
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={settingsDraft.excludeGroups}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                excludeGroups: e.target.checked,
                              })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </label>

                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
                          <label className="flex items-center gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={settingsDraft.morningBriefingEnabled}
                              onChange={(e) =>
                                setSettingsDraft({
                                  ...settingsDraft,
                                  morningBriefingEnabled: e.target.checked,
                                })
                              }
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                            />
                            <div>
                              <p className="text-xs font-semibold text-slate-900">
                                Daily Morning Briefing (IST)
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Automatically compile and deliver your daily executive digest
                              </p>
                            </div>
                          </label>
                          <input
                            type="time"
                            value={settingsDraft.morningBriefingTimeIst}
                            onChange={(e) =>
                              setSettingsDraft({
                                ...settingsDraft,
                                morningBriefingTimeIst: e.target.value,
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Per-Chat Privacy Firewall Table */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Lock className="h-4 w-4 text-violet-600" />
                        <div>
                          <h2 className="text-sm font-semibold text-slate-900">
                            Per-Chat Privacy Firewall
                          </h2>
                          <p className="text-xs text-slate-500">
                            Control exactly which chats QuantumClaw can Read & Write, Read-Only, or ignore completely
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-slate-500">
                        {workspace?.chats.length || 0} chats
                      </span>
                    </div>

                    {!workspace?.chats || workspace.chats.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                        Sync your WhatsApp chats above to configure per-chat privacy permissions.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="py-2.5 pr-4 font-semibold">Contact / Chat</th>
                              <th className="py-2.5 pr-4 font-semibold">Type</th>
                              <th className="py-2.5 font-semibold text-right">
                                Firewall Permission
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {workspace.chats.map((chat) => (
                              <tr key={chat.id}>
                                <td className="py-3 pr-4">
                                  <p className="font-semibold text-slate-900">{chat.name}</p>
                                  <p className="text-[11px] text-slate-400">{chat.phone}</p>
                                </td>
                                <td className="py-3 pr-4">
                                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                                    {chat.isGroup ? (
                                      <>
                                        <Users className="h-3 w-3" /> Group
                                      </>
                                    ) : (
                                      <>
                                        <User className="h-3 w-3" /> Direct
                                      </>
                                    )}
                                  </span>
                                </td>
                                <td className="py-3 text-right">
                                  <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                                    {(
                                      [
                                        { id: 'read_write', label: 'Read & Write' },
                                        { id: 'read_only', label: 'Read-Only' },
                                        { id: 'blocked', label: 'Blocked' },
                                      ] as { id: ChatPermission; label: string }[]
                                    ).map((opt) => (
                                      <button
                                        key={opt.id}
                                        onClick={() =>
                                          handleChatPermission(chat.id, opt.id)
                                        }
                                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                          chat.permission === opt.id
                                            ? opt.id === 'blocked'
                                              ? 'bg-rose-600 text-white'
                                              : opt.id === 'read_only'
                                              ? 'bg-amber-500 text-white'
                                              : 'bg-emerald-600 text-white'
                                            : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Authorized Team Numbers & AI API Keys */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    {/* Authorized Team Numbers */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-emerald-600" />
                        <h2 className="text-sm font-semibold text-slate-900">
                          Authorized Team Numbers
                        </h2>
                      </div>
                      <p className="text-xs text-slate-500">
                        Only these WhatsApp numbers can invoke QuantumClaw commands ({settingsDraft.commandPrefix}).
                      </p>

                      <div className="space-y-2">
                        {settingsDraft.authorizedPhones.map((member) => (
                          <div
                            key={member.phone}
                            className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                          >
                            <div>
                              <p className="text-xs font-semibold text-slate-900">
                                {member.name}{' '}
                                <span className="ml-1 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700">
                                  {member.role}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500">{member.phone}</p>
                            </div>
                            {member.role !== 'Owner' && (
                              <button
                                onClick={() => handleRemoveAuthorizedPhone(member.phone)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 pt-1">
                        <input
                          placeholder="Name"
                          value={newAuthMember.name}
                          onChange={(e) =>
                            setNewAuthMember({ ...newAuthMember, name: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                        />
                        <input
                          placeholder="Phone (91...)"
                          value={newAuthMember.phone}
                          onChange={(e) =>
                            setNewAuthMember({ ...newAuthMember, phone: e.target.value })
                          }
                          className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddAuthorizedPhone}
                          className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Member
                        </button>
                      </div>
                    </div>

                    {/* AI Provider & API Keys */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                      <div className="flex items-center gap-2">
                        <Key className="h-4 w-4 text-violet-600" />
                        <h2 className="text-sm font-semibold text-slate-900">
                          AI Provider & API Keys
                        </h2>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Active AI Provider
                        </label>
                        <select
                          value={settingsDraft.aiProvider}
                          onChange={(e) =>
                            setSettingsDraft({
                              ...settingsDraft,
                              aiProvider: e.target.value as ClawSettings['aiProvider'],
                            })
                          }
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-violet-500 focus:outline-none"
                        >
                          <option value="auto">Auto (Best Available)</option>
                          <option value="openai">OpenAI (GPT-4o)</option>
                          <option value="gemini">Google Gemini</option>
                          <option value="sarvam">Sarvam AI (Indic / Voice)</option>
                        </select>
                      </div>

                      {(
                        [
                          { key: 'openaiApiKey', label: 'OpenAI API Key', placeholder: 'sk-...' },
                          { key: 'geminiApiKey', label: 'Gemini API Key', placeholder: 'AIza...' },
                          { key: 'sarvamApiKey', label: 'Sarvam API Key', placeholder: 'sk_...' },
                        ] as const
                      ).map((field) => (
                        <div key={field.key}>
                          <label className="block text-xs font-medium text-slate-600 mb-1">
                            {field.label}
                          </label>
                          <div className="relative">
                            <input
                              type={showKeys[field.key] ? 'text' : 'password'}
                              value={settingsDraft[field.key] || ''}
                              onChange={(e) =>
                                setSettingsDraft({
                                  ...settingsDraft,
                                  [field.key]: e.target.value,
                                })
                              }
                              placeholder={field.placeholder}
                              className="w-full rounded-xl border border-slate-200 pl-3 pr-10 py-2 text-xs font-mono focus:border-violet-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setShowKeys((prev) => ({
                                  ...prev,
                                  [field.key]: !prev[field.key],
                                }))
                              }
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                            >
                              {showKeys[field.key] ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}

                      <div className="pt-1 flex justify-end">
                        <button
                          onClick={handleSaveSettings}
                          disabled={busyAction === 'save_settings'}
                          className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          {busyAction === 'save_settings'
                            ? 'Saving Keys...'
                            : 'Save All Settings'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* SKILL.md Viewer Modal */}
      {skillModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setSkillModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {skillModal.skill.name}
                  </h3>
                  <span className="rounded bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-violet-700">
                    {skillModal.skill.category}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {skillModal.skill.path}
                  {skillModal.fetchedAt
                    ? ` · Saved ${formatRelativeTime(skillModal.fetchedAt)}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {skillModal.content && (
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(skillModal.content);
                      showToast('Copied SKILL.md to clipboard', 'info');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                )}
                <button
                  onClick={() => setSkillModal(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#0b1117] p-5 text-slate-200">
              {skillModal.loading ? (
                <div className="flex items-center gap-2.5 py-12 justify-center text-xs text-slate-400">
                  <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" />
                  Fetching full SKILL.md from aitmpl.com catalog...
                </div>
              ) : skillModal.error ? (
                <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 text-xs text-rose-300">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  {skillModal.error}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-200">
                  {skillModal.content}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50">
          <div
            className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold shadow-lg border ${
              toast.type === 'error'
                ? 'bg-rose-950 text-rose-100 border-rose-800'
                : toast.type === 'info'
                ? 'bg-[#0b1117] text-slate-100 border-slate-700'
                : 'bg-emerald-950 text-emerald-100 border-emerald-800'
            }`}
          >
            {toast.type === 'error' ? (
              <AlertCircle className="h-4 w-4 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
