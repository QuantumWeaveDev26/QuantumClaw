export type ChatPermission = 'read_write' | 'read_only' | 'blocked';
export type TriageBucket = 'needs_you' | 'waiting' | 'later';

export interface ClawChat {
  id: string;
  name: string;
  phone: string;
  isGroup: boolean;
  permission: ChatPermission;
  triage: TriageBucket;
  commitmentNote?: string;
  lastMessage: string;
  lastDirection: 'inbound' | 'outbound';
  lastTimestamp: string;
  messages: {
    id: string;
    direction: 'inbound' | 'outbound';
    body: string;
    timestamp: string;
    isVoiceNote?: boolean;
  }[];
}

export interface ApprovalDraft {
  id: string;
  targetPhone: string;
  targetName: string;
  message: string;
  reason: string;
  source: 'self_chat' | 'mission' | 'automation' | 'web_agent';
  status: 'pending' | 'approved_sent' | 'rejected' | 'failed';
  createdAt: string;
  resolvedAt?: string;
  error?: string;
}

export interface ClawMission {
  id: string;
  title: string;
  goal: string;
  targetName: string;
  targetPhone: string;
  deadlineIst: string;
  status: 'active' | 'waiting_reply' | 'completed' | 'escalated' | 'paused';
  requireApproval: boolean;
  checkInIntervalHours: number;
  lastActionAt?: string;
  nextCheckAt?: string;
  log: { time: string; note: string }[];
  createdAt: string;
}

export interface ClawAutomation {
  id: string;
  name: string;
  description: string;
  scheduleTimeIst: string; // HH:MM IST
  days: ('Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun')[];
  type: 'morning_briefing' | 'commitment_digest' | 'team_checkin' | 'custom_prompt';
  targetPhones: string[];
  prompt: string;
  active: boolean;
  lastRunDateIst?: string;
}

export interface WikiEntry {
  id: string;
  title: string;
  category: 'SOP' | 'Note' | 'Link' | 'Pricing' | 'Client' | 'Voice Note';
  content: string;
  url?: string;
  tags: string[];
  createdAt: string;
}

export interface SkillItem {
  id: string;
  name: string;
  category: string;
  description: string;
  content: string;
  downloads: number;
  path: string;
}

export interface ClawSettings {
  brandName: string;
  ownerName: string;
  ownerPhone: string;
  authorizedPhones: { phone: string; name: string; role: 'Owner' | 'Team' }[];
  commandPrefix: string; // e.g., /qclaw
  approvalFirstMode: boolean; // Default true — Perisclaw safety guardrail
  excludeGroups: boolean;
  morningBriefingEnabled: boolean;
  morningBriefingTimeIst: string;
  aiProvider: 'auto' | 'openai' | 'gemini' | 'sarvam';
  openaiApiKey?: string;
  geminiApiKey?: string;
  sarvamApiKey?: string;
  webhookUrl?: string;
}

export interface ClawWorkspace {
  settings: ClawSettings;
  chats: ClawChat[];
  approvals: ApprovalDraft[];
  missions: ClawMission[];
  automations: ClawAutomation[];
  wiki: WikiEntry[];
  enabledSkillIds: string[];
  savedSkills: Record<string, { content: string; fetchedAt: string }>;
  agentHistory: { role: 'user' | 'assistant'; text: string; time: string }[];
  updatedAt: string;
}
