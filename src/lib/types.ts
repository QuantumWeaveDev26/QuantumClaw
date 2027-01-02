export type ChatPermission = 'read_write' | 'read_only' | 'blocked';
export type TriageBucket = 'needs_you' | 'waiting' | 'later';
export type GlobalSendPolicy = 'ask_first' | 'never';
export type McpScope = 'read_only' | 'read_write';

export interface ClawChat {
  id: string;
  name: string;
  phone: string;
  isGroup: boolean;
  permission: ChatPermission;
  archived?: boolean;
  isPromotional?: boolean;
  isBusinessTemplate?: boolean;
  verifiedBusinessName?: string;
  sendsWithoutAsking?: boolean;
  triage: TriageBucket;
  snoozedUntil?: string;
  taskDone?: boolean;
  commitmentNote?: string;
  lastMessage: string;
  lastDirection: 'inbound' | 'outbound';
  lastTimestamp: string;
  inboxOrder?: number;
  avatarUrl?: string;
  participants?: string[];
  messages: {
    id: string;
    direction: 'inbound' | 'outbound';
    body: string;
    timestamp: string;
    senderName?: string;
    senderPhone?: string;
    senderAvatarUrl?: string;
    isVoiceNote?: boolean;
    isBusinessTemplate?: boolean;
    mediaUrl?: string;
    mediaType?: 'image' | 'video' | 'audio' | 'document' | 'sticker';
    fileName?: string;
  }[];
}

export interface ClawMatter {
  id: string;
  title: string;
  summary: string;
  chatId: string;
  chatName: string;
  avatarUrl?: string;
  bucket: TriageBucket;
  dueLabel?: string;
  dueAtIso?: string;
  evidenceMsgId?: string;
  done?: boolean;
  resolvedAt?: string;
  nudgedAt?: string;
  updatedAt: string;
}

export interface ApprovalDraft {
  id: string;
  channel?: 'whatsapp' | 'email' | 'whatsapp_batch' | 'whatsapp_status';
  targetPhone: string;
  targetPhones?: { name: string; phone: string }[];
  targetEmail?: string;
  cc?: string[];
  subject?: string;
  threadId?: string;
  inReplyTo?: string;
  targetName: string;
  message: string;
  quotedMessageId?: string;
  quotedText?: string;
  quotedFromMe?: boolean;
  mentionPhones?: string[];
  sendAsAssistant?: boolean;
  idempotencyKey?: string;
  attachmentPath?: string;
  attachmentName?: string;
  reason: string;
  source: 'self_chat' | 'mission' | 'automation' | 'web_agent';
  status: 'pending' | 'approved_sent' | 'rejected' | 'failed';
  metaMessageId?: string;
  notifiedAt?: string;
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
  endDateIso?: string;
  status: 'active' | 'waiting_reply' | 'completed' | 'escalated' | 'paused' | 'archived';
  requireApproval: boolean;
  checkInIntervalHours: number;
  nudgeCount?: number;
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

export interface VaultLogin {
  id: string;
  alias: string;
  origin: string;
  username: string;
  passwordMasked: string;
  passwordEncrypted?: string;
  createdAt: string;
}

export interface ConnectedApp {
  id: string;
  name: string;
  category: 'Google' | 'Productivity' | 'CRM & Payments' | 'Custom MCP';
  description: string;
  connected: boolean;
  endpointUrl?: string;
  connectedAt?: string;
}

export interface McpClientGrant {
  id: string;
  clientName: string;
  scope: McpScope;
  token: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface AssistantSkill {
  id: string;
  name: string;
  type: 'custom' | 'builtin';
  description: string;
  instructions: string;
  enabled: boolean;
  updatedAt: string;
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

export interface GoogleOAuthTokens {
  email?: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // epoch ms
  scope?: string;
  connectedAt: string;
}

export interface UserFact {
  id: string;
  key: string;
  value: string;
  source: string;
  updatedAt: string;
}

export interface ClawSettings {
  brandName: string;
  orgId: string;
  memberSince: string;
  ownerName: string;
  ownerPhone: string;
  timezone: string;
  personalInstructions: string;
  authorizedPhones: { phone: string; name: string; role: 'Owner' | 'Team' }[];
  commandPrefix: string; // e.g., /Qone
  approvalFirstMode: boolean;
  globalSendPolicy: GlobalSendPolicy;
  autoManageLabels: boolean;
  saveContactsPolicy: 'allow' | 'never';
  excludeGroups: boolean;
  hardRules: string[];
  morningBriefingEnabled: boolean;
  morningBriefingTimeIst: string;
  aiProvider: 'auto' | 'openai' | 'gemini' | 'sarvam';
  agentModel?: string;
  openaiApiKey?: string;
  geminiApiKey?: string;
  sarvamApiKey?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  publicBaseUrl?: string;
  googleOAuth?: GoogleOAuthTokens;
  webhookUrl?: string;
  proactiveDraftSuggestions?: boolean;
  hourlyPulseEnabled?: boolean;
  hourlyPulseIntervalMinutes?: number;
  voiceReplyMode?: boolean;
  qoneFlowApiKey?: string;
  lastDisconnectAlertAt?: string;
}

export interface TeamMemberRole {
  id: string;
  name: string;
  role: string;
  phone: string;
  email?: string;
  skills: string[];
}

export interface N8nWorkflowSkill {
  id: string;
  name: string;
  description: string;
  webhookUrl: string;
  active: boolean;
  createdAt: string;
}

export interface BillingProfile {
  plan: 'free' | 'starter' | 'pro' | 'agency';
  status: 'active' | 'trial' | 'past_due';
  referralCode: string;
  referralsCount: number;
  freeMonthsEarned: number;
  razorpayCustomerId?: string;
}

export interface ClawReminder {
  id: string;
  kind: 'self_reminder' | 'scheduled_whatsapp';
  dueAtIso: string;
  dueLabelIst: string;
  repeatMinutes?: number;
  targetName?: string;
  targetPhone?: string;
  message: string;
  status: 'scheduled' | 'sent' | 'cancelled';
  createdAt: string;
  sentAt?: string;
  error?: string;
}

export interface WatchRule {
  id: string;
  name: string;
  triggerType: 'keyword' | 'sender' | 'media_document' | 'any_inbound';
  matchValue: string;
  actionType: 'alert_owner' | 'save_to_wiki' | 'log_to_sheet' | 'auto_draft';
  actionConfig?: {
    sheetName?: string;
    note?: string;
    replyHint?: string;
  };
  active: boolean;
  triggerCount: number;
  lastTriggeredAt?: string;
  createdAt: string;
}

export interface MeetingCommitment {
  owner: string;
  task: string;
  deadline?: string;
  delegated?: boolean;
  missionId?: string;
}

export interface MeetingContextEntry {
  id: string;
  title: string;
  source: 'gmeet' | 'whatsapp_call' | 'phone_call' | 'in_person' | 'voice_note';
  clientName?: string;
  participants: string[];
  transcript: string;
  summary: string;
  commitments: MeetingCommitment[];
  createdAt: string;
}

export interface UsageMetrics {
  dateIst: string;
  turnsToday: number;
  dailyLimit: number;
  byFeature: Record<string, number>;
  last7Days: { dateIst: string; turns: number }[];
}

export interface MobileDeviceRecord {
  id: string;
  platform: 'android' | 'web_push';
  deviceName?: string;
  appVersion?: string;
  pushToken?: string;
  registeredAt: string;
  lastSeenAt: string;
}

export interface MobileAppPrefs {
  biometricLockEnabled?: boolean;
  notifyApprovals?: boolean;
  notifyDeadlines?: boolean;
  notifySecrets?: boolean;
  notifyUrgentChats?: boolean;
  quietHoursStartIst?: string; // e.g. "22:00"
  quietHoursEndIst?: string; // e.g. "07:30"
}

export interface FocusShieldState {
  active: boolean;
  label: string; // e.g. "Deep Work", "In Client Meeting", "Driving"
  startedAt: string;
  endsAt: string;
  autoAckMessage: string;
  vipPhones: string[];
  ackedChatIds: string[];
  heldMessages: Array<{
    chatId: string;
    chatName: string;
    phone: string;
    body: string;
    timestamp: string;
    isVip?: boolean;
  }>;
}

export interface LedgerEntry {
  id: string;
  dateIso: string;
  vendor: string;
  amountInr: number;
  direction: 'expense' | 'income';
  category: 'travel' | 'food' | 'telecom' | 'software' | 'client_payment' | 'bills' | 'other';
  source: 'whatsapp' | 'gmail' | 'manual';
  sourceChatName: string;
  refId?: string;
  recurringRenewalIso?: string;
  notes?: string;
}

export interface PhoneActionTask {
  id: string;
  app:
    | 'abhibus'
    | 'redbus'
    | 'swiggy'
    | 'zomato'
    | 'blinkit'
    | 'zepto'
    | 'uber'
    | 'ola'
    | 'rapido'
    | 'amazon'
    | 'irctc'
    | 'makemytrip'
    | 'maps'
    | 'upi'
    | 'dialer'
    | 'web';
  title: string;
  description: string;
  deepLinkUrl: string;
  fallbackWebUrl: string;
  status: 'pending' | 'opened' | 'completed' | 'dismissed';
  createdAt: string;
}

export interface UserLocationSnapshot {
  lat: number;
  lng: number;
  accuracyMeters?: number;
  area?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  address?: string;
  source: 'android_gps' | 'web_gps' | 'manual';
  updatedAt: string;
}

export interface PhoneUiNode {
  index: number;
  className?: string;
  text?: string;
  contentDesc?: string;
  viewId?: string;
  clickable?: boolean;
  editable?: boolean;
  scrollable?: boolean;
  bounds?: { left: number; top: number; right: number; bottom: number };
}

export interface PhoneAutomationJob {
  id: string;
  app: string;
  targetPackage: string;
  goal: string;
  status: 'queued' | 'running' | 'awaiting_payment' | 'completed' | 'failed' | 'cancelled';
  stepCount: number;
  maxSteps: number;
  lastScreenSummary?: string;
  lastActionNote?: string;
  resultSummary?: string;
  error?: string;
  history: Array<{ step: number; action: string; detail: string; at: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface CommuteBriefingRecord {
  id: string;
  createdAt: string;
  script: string;
  audioUrl?: string;
  durationHintSec: number;
  deliveredToWhatsApp?: boolean;
}

export interface ClawWorkspace {
  settings: ClawSettings;
  chats: ClawChat[];
  contacts?: { name: string; phone: string; email?: string }[];
  userFacts?: UserFact[];
  matters?: ClawMatter[];
  reminders?: ClawReminder[];
  watchRules?: WatchRule[];
  meetingContexts?: MeetingContextEntry[];
  chatNotes?: Record<string, string>;
  usage?: UsageMetrics;
  teamDirectory?: TeamMemberRole[];
  n8nWorkflows?: N8nWorkflowSkill[];
  billing?: BillingProfile;
  mobileDevices?: MobileDeviceRecord[];
  mobilePrefs?: MobileAppPrefs;
  lastKnownLocation?: UserLocationSnapshot;
  focusShield?: FocusShieldState;
  ledgerEntries?: LedgerEntry[];
  phoneTasks?: PhoneActionTask[];
  phoneAutomationJobs?: PhoneAutomationJob[];
  latestCommuteBriefing?: CommuteBriefingRecord;
  preCallDossierSentEventIds?: string[];
  syncedMeetDriveFileIds?: string[];
  lastMeetSyncAt?: string;
  proactiveSuggestedChatKeys?: string[];
  lastHourlyPulseAt?: string;
  proactiveNotifiedChatKeys?: string[];
  lastCommitmentScanAt?: string;
  acknowledgedSecretIds?: string[];
  sentIdempotencyKeys?: Record<string, string>;
  lastBriefItems?: { index: number; chatId: string; chatName: string; title: string }[];
  lastGmailIntakeAt?: string;
  briefedCalendarEventIds?: string[];
  approvals: ApprovalDraft[];
  missions: ClawMission[];
  automations: ClawAutomation[];
  wiki: WikiEntry[];
  vaultLogins: VaultLogin[];
  connectedApps: ConnectedApp[];
  mcpClients: McpClientGrant[];
  assistantSkills: AssistantSkill[];
  enabledSkillIds: string[];
  savedSkills: Record<string, { content: string; fetchedAt: string }>;
  agentHistory: { role: 'user' | 'assistant'; text: string; time: string; toolSummary?: string }[];
  updatedAt: string;
}
