import fs from 'fs';
import path from 'path';
import { AssistantSkill, ClawWorkspace, ConnectedApp } from './types';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const STATE_PATH = path.join(DATA_DIR, 'quantumclaw-state.json');

export function createDefaultConnectedApps(): ConnectedApp[] {
  return [
    {
      id: 'app-gmail',
      name: 'Gmail',
      category: 'Google',
      description: 'Read priority threads, summarize newsletters, and draft replies.',
      connected: false,
    },
    {
      id: 'app-gcal',
      name: 'Google Calendar',
      category: 'Google',
      description: 'Check daily schedule, free slots, and meeting prep briefs.',
      connected: false,
    },
    {
      id: 'app-gdrive',
      name: 'Google Drive',
      category: 'Google',
      description: 'Search proposals, decks, and reference documents.',
      connected: false,
    },
    {
      id: 'app-gsheets',
      name: 'Google Sheets',
      category: 'Google',
      description: 'Read trackers, lead sheets, and financial summaries.',
      connected: false,
    },
    {
      id: 'app-gcontacts',
      name: 'Google Contacts',
      category: 'Google',
      description: 'Look up client contact details and company roles.',
      connected: false,
    },
    {
      id: 'app-notion',
      name: 'Notion',
      category: 'Productivity',
      description: 'Sync SOPs, meeting notes, and project wikis.',
      connected: false,
    },
    {
      id: 'app-hubspot',
      name: 'HubSpot',
      category: 'CRM & Payments',
      description: 'Inspect pipeline deals, lead stages, and follow-up tasks.',
      connected: false,
    },
    {
      id: 'app-stripe',
      name: 'Stripe',
      category: 'CRM & Payments',
      description: 'Check invoice status, failed payments, and revenue snapshots.',
      connected: false,
    },
    {
      id: 'app-calendly',
      name: 'Calendly',
      category: 'Productivity',
      description: 'Share booking links and track upcoming booked calls.',
      connected: false,
    },
  ];
}

export function createDefaultAssistantSkills(now: string): AssistantSkill[] {
  return [
    {
      id: 'skill-morning-briefing',
      name: 'Morning Executive Briefing',
      type: 'builtin',
      description: 'Compiles a crisp daily digest of Needs You chats, open commitments, pending drafts, and active missions.',
      instructions:
        'Group updates into Needs Your Reply, Waiting On Others, Pending Approvals, and Active Missions. Keep each bullet under 18 words and highlight urgent deadlines in IST.',
      enabled: true,
      updatedAt: now,
    },
    {
      id: 'skill-commitment-triage',
      name: 'Commitment & Follow-Up Triage',
      type: 'builtin',
      description: 'Detects promises, unanswered questions, and overdue follow-ups across allowed WhatsApp chats.',
      instructions:
        'Flag any message where the owner promised a deliverable or a client is waiting for a response. Suggest a concrete next action and recommended follow-up window.',
      enabled: true,
      updatedAt: now,
    },
    {
      id: 'skill-polite-reply',
      name: 'Polite Client Reply Drafter',
      type: 'builtin',
      description: 'Drafts warm, concise, executive-grade WhatsApp replies while respecting hard rules and approval guardrails.',
      instructions:
        'Write natural, concise WhatsApp messages without robotic filler. Never promise discounts, pricing, or binding timelines unless explicitly authorized by the owner.',
      enabled: true,
      updatedAt: now,
    },
    {
      id: 'skill-voice-actions',
      name: 'Voice Note to Action Items',
      type: 'builtin',
      description: 'Turns incoming or self-chat voice notes into structured action items, tasks, and wiki entries.',
      instructions:
        'Extract key decisions, owners, deadlines, and follow-up messages from transcribed voice notes. Present a scannable checklist with suggested drafts if outreach is needed.',
      enabled: true,
      updatedAt: now,
    },
  ];
}

export function createInitialWorkspace(): ClawWorkspace {
  const now = new Date().toISOString();
  return {
    settings: {
      brandName: process.env.NEXT_PUBLIC_BRAND_NAME || 'Qone',
      orgId: 'org_qclaw_2026',
      memberSince: now,
      ownerName: 'Naveen Reddy',
      ownerPhone: '919380815125',
      timezone: 'Asia/Kolkata',
      personalInstructions:
        'Keep replies crisp, executive, and WhatsApp-friendly. Default to IST timings and always verify before making commitments.',
      authorizedPhones: [
        { phone: '919380815125', name: 'Naveen Reddy', role: 'Owner' },
      ],
      commandPrefix: '/Qone',
      approvalFirstMode: true,
      globalSendPolicy: 'ask_first',
      autoManageLabels: true,
      saveContactsPolicy: 'never',
      excludeGroups: true,
      hardRules: [
        'Never commit to discounts or pricing without owner approval',
        'Never share confidential financial or personal data in external chats',
      ],
      morningBriefingEnabled: true,
      morningBriefingTimeIst: '08:00',
      proactiveDraftSuggestions: true,
      hourlyPulseEnabled: true,
      hourlyPulseIntervalMinutes: 60,
      aiProvider: 'auto',
      openaiApiKey: process.env.OPENAI_API_KEY || '',
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      sarvamApiKey: process.env.SARVAM_API_KEY || '',
      webhookUrl: process.env.SMTP_WEBHOOK_URL || '',
    },
    chats: [],
    approvals: [],
    missions: [],
    automations: [
      {
        id: 'auto-morning-digest',
        name: 'Morning digest',
        description: 'Sends a crisp WhatsApp digest of Sorted, Waiting on you, and FYI threads every morning.',
        scheduleTimeIst: '08:00',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        type: 'morning_briefing',
        targetPhones: ['919380815125'],
        prompt: 'Give me my morning executive brief of messages and commitments in Sorted, Waiting on you, and FYI format.',
        active: true,
      },
      {
        id: 'auto-afternoon-checkin',
        name: 'Afternoon check-in',
        description: 'Midday pulse check on unanswered chats and pending approvals.',
        scheduleTimeIst: '14:00',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        type: 'commitment_digest',
        targetPhones: ['919380815125'],
        prompt: 'Give me a quick afternoon check-in of messages waiting on me today.',
        active: false,
      },
      {
        id: 'auto-evening-wrapup',
        name: 'Evening wrap-up',
        description: 'Flags any promises or unanswered client messages before you wrap up for the day.',
        scheduleTimeIst: '20:00',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        type: 'commitment_digest',
        targetPhones: ['919380815125'],
        prompt: 'Give me my evening wrap-up of today messages in Sorted, Waiting on you, and FYI format.',
        active: true,
      },
      {
        id: 'auto-week-review',
        name: 'Week in review',
        description: 'Sunday evening summary of open commitments, missions, and follow-ups for the coming week.',
        scheduleTimeIst: '18:00',
        days: ['Sun'],
        type: 'commitment_digest',
        targetPhones: ['919380815125'],
        prompt: 'Give me my weekly review of open commitments, missions, and key conversations.',
        active: true,
      },
    ],
    wiki: [
      {
        id: 'wiki-brandmint-overview',
        title: 'BrandMint AI & QuantumWeave AI â€” Core Offerings',
        category: 'SOP',
        content:
          'BrandMint AI (Bangalore) builds connected business systems: Website Design, AI Ad Creatives & Reels, Targeted Meta Ads (first week funded up to â‚¹3,000), QWAI Automated Sales OS (one-time setup â‚¹24,999â€“â‚¹99,999), and Qone Executive WhatsApp AI.',
        url: 'https://brandmintai.io/',
        tags: ['brandmint', 'pricing', 'offerings', 'qwai'],
        createdAt: now,
      },
    ],
    vaultLogins: [],
    connectedApps: createDefaultConnectedApps(),
    mcpClients: [],
    assistantSkills: createDefaultAssistantSkills(now),
    enabledSkillIds: [],
    savedSkills: {},
    agentHistory: [],
    updatedAt: now,
  };
}

function getWorkspacePathForUser(userId = 'owner'): string {
  const clean = String(userId || 'owner').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'owner';
  if (clean === 'owner') return STATE_PATH;
  const tenantDir = path.join(DATA_DIR, 'tenants', clean);
  fs.mkdirSync(tenantDir, { recursive: true });
  return path.join(tenantDir, 'workspace.json');
}

export function listAllTenantIds(): string[] {
  const ids = new Set<string>(['owner']);
  try {
    const tenantsRoot = path.join(DATA_DIR, 'tenants');
    if (fs.existsSync(tenantsRoot)) {
      for (const entry of fs.readdirSync(tenantsRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) ids.add(entry.name);
      }
    }
  } catch {
    // ignore
  }
  return Array.from(ids);
}

export function getWorkspace(userId = 'owner'): ClawWorkspace {
  const targetPath = getWorkspacePathForUser(userId);
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    if (fs.existsSync(targetPath)) {
      const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) as Partial<ClawWorkspace>;
      const base = createInitialWorkspace();
      const mergedSettings = {
        ...base.settings,
        ...(parsed.settings || {}),
        hardRules: Array.isArray(parsed.settings?.hardRules)
          ? parsed.settings.hardRules
          : base.settings.hardRules,
      };
      return {
        ...base,
        ...parsed,
        settings: mergedSettings,
        chats: Array.isArray(parsed.chats) ? parsed.chats : base.chats,
        contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
        reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
        watchRules: Array.isArray(parsed.watchRules) ? parsed.watchRules : [],
        meetingContexts: Array.isArray(parsed.meetingContexts) ? parsed.meetingContexts : [],
        chatNotes: parsed.chatNotes && typeof parsed.chatNotes === 'object' ? parsed.chatNotes : {},
        usage: parsed.usage,
        lastHourlyPulseAt: parsed.lastHourlyPulseAt,
        proactiveNotifiedChatKeys: Array.isArray(parsed.proactiveNotifiedChatKeys)
          ? parsed.proactiveNotifiedChatKeys
          : [],
        lastCommitmentScanAt: parsed.lastCommitmentScanAt,
        acknowledgedSecretIds: Array.isArray(parsed.acknowledgedSecretIds)
          ? parsed.acknowledgedSecretIds
          : [],
        sentIdempotencyKeys:
          parsed.sentIdempotencyKeys && typeof parsed.sentIdempotencyKeys === 'object'
            ? parsed.sentIdempotencyKeys
            : {},
        mobileDevices: Array.isArray(parsed.mobileDevices) ? parsed.mobileDevices : [],
        mobilePrefs:
          parsed.mobilePrefs && typeof parsed.mobilePrefs === 'object'
            ? parsed.mobilePrefs
            : {
                biometricLockEnabled: false,
                notifyApprovals: true,
                notifyDeadlines: true,
                notifySecrets: true,
                notifyUrgentChats: true,
                quietHoursStartIst: '22:30',
                quietHoursEndIst: '07:30',
              },
        focusShield: parsed.focusShield && typeof parsed.focusShield === 'object' ? parsed.focusShield : undefined,
        lastKnownLocation:
          parsed.lastKnownLocation && typeof parsed.lastKnownLocation === 'object'
            ? parsed.lastKnownLocation
            : undefined,
        ledgerEntries: Array.isArray(parsed.ledgerEntries) ? parsed.ledgerEntries : [],
        phoneTasks: Array.isArray(parsed.phoneTasks) ? parsed.phoneTasks : [],
        phoneAutomationJobs: Array.isArray(parsed.phoneAutomationJobs) ? parsed.phoneAutomationJobs : [],
        latestCommuteBriefing:
          parsed.latestCommuteBriefing && typeof parsed.latestCommuteBriefing === 'object'
            ? parsed.latestCommuteBriefing
            : undefined,
        preCallDossierSentEventIds: Array.isArray(parsed.preCallDossierSentEventIds)
          ? parsed.preCallDossierSentEventIds
          : [],
        lastBriefItems: Array.isArray(parsed.lastBriefItems) ? parsed.lastBriefItems : [],
        briefedCalendarEventIds: Array.isArray(parsed.briefedCalendarEventIds) ? parsed.briefedCalendarEventIds : [],
        approvals: Array.isArray(parsed.approvals) ? parsed.approvals : base.approvals,
        missions: Array.isArray(parsed.missions) ? parsed.missions : base.missions,
        automations: Array.isArray(parsed.automations) ? parsed.automations : base.automations,
        wiki: Array.isArray(parsed.wiki) ? parsed.wiki : base.wiki,
        vaultLogins: Array.isArray(parsed.vaultLogins) ? parsed.vaultLogins : base.vaultLogins,
        connectedApps: Array.isArray(parsed.connectedApps)
          ? parsed.connectedApps
          : base.connectedApps,
        mcpClients: Array.isArray(parsed.mcpClients) ? parsed.mcpClients : base.mcpClients,
        assistantSkills: Array.isArray(parsed.assistantSkills)
          ? parsed.assistantSkills
          : base.assistantSkills,
        enabledSkillIds: Array.isArray(parsed.enabledSkillIds) ? parsed.enabledSkillIds : [],
        savedSkills: parsed.savedSkills && typeof parsed.savedSkills === 'object' ? parsed.savedSkills : {},
        agentHistory: Array.isArray(parsed.agentHistory) ? parsed.agentHistory.slice(-50) : [],
      };
    }
  } catch {
    // fall through to fresh workspace
  }
  const initial = createInitialWorkspace();
  if (userId !== 'owner') {
    initial.settings.orgId = `org_${userId}`;
    initial.settings.ownerName = 'Qone User';
    initial.settings.ownerPhone = '';
    initial.settings.authorizedPhones = [];
    initial.automations = initial.automations.map((a) => ({ ...a, targetPhones: [] }));
    initial.wiki = [];
    initial.missions = [];
  }
  saveWorkspace(initial, userId);
  return initial;
}

export function saveWorkspace(state: ClawWorkspace, userId = 'owner'): void {
  const targetPath = getWorkspacePathForUser(userId);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  state.updatedAt = new Date().toISOString();
  // Atomic temp-file write + rename prevents partial/corrupted JSON under concurrent sync & scheduler writes
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    // Windows fallback if destination briefly locked
    fs.copyFileSync(tmpPath, targetPath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

export function resetWorkspace(userId = 'owner'): ClawWorkspace {
  const fresh = createInitialWorkspace();
  if (userId !== 'owner') {
    fresh.settings.orgId = `org_${userId}`;
    fresh.settings.ownerName = 'Qone User';
    fresh.settings.ownerPhone = '';
    fresh.settings.authorizedPhones = [];
    fresh.automations = fresh.automations.map((a) => ({ ...a, targetPhones: [] }));
    fresh.wiki = [];
    fresh.missions = [];
  }
  saveWorkspace(fresh, userId);
  return fresh;
}
