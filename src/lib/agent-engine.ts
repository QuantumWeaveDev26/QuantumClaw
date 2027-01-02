import { ApprovalDraft, ClawMission, ClawWorkspace, WikiEntry } from './types';
import {
  AGENT_TOOLS,
  AgentToolContext,
  OUTBOUND_GUARDED_TOOLS,
  executeAgentTool,
  getPublicBaseUrl,
} from './agent-tools';
import { buildOwnerWritingVoice } from './writing-voice';
import { getBrowserSessionStatus } from './cloud-browser';
import { redactSecrets } from './secret-guard';
import { validateAndSanitizeReply } from './wa-search';

const MAX_TOOL_ROUNDS = 14;
const MAX_HISTORY_TURNS = 14;
const MAX_TOOL_OUTPUT_CHARS = 20000;
const OPENAI_TIMEOUT_MS = 55000;

let lastOpenAiFailure: { code?: string; message?: string; status?: number; at: number } | null = null;

export function getLastOpenAiFailureReason(): { code?: string; message?: string; status?: number } | null {
  if (!lastOpenAiFailure || Date.now() - lastOpenAiFailure.at > 30_000) return null;
  return {
    code: lastOpenAiFailure.code,
    message: lastOpenAiFailure.message,
    status: lastOpenAiFailure.status,
  };
}

export interface AgenticLoopResult {
  text: string;
  mutated: boolean;
  createdApproval?: ApprovalDraft;
  createdMission?: ClawMission;
  createdWiki?: WikiEntry;
  toolSummary?: string;
  modelUsed?: string;
}

function formatIstDayLabel(date: Date): { pretty: string; isoDate: string } {
  const isoDate = date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return {
    pretty: `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`,
    isoDate,
  };
}

function buildExactIstCalendarAnchor(now = new Date()): string {
  const istTime24 = now.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const istTime12 = now.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const yesterday = formatIstDayLabel(new Date(now.getTime() - 86400_000));
  const today = formatIstDayLabel(now);
  const tomorrow = formatIstDayLabel(new Date(now.getTime() + 86400_000));

  const next7: string[] = [];
  for (let offset = 2; offset <= 7; offset++) {
    const d = formatIstDayLabel(new Date(now.getTime() + offset * 86400_000));
    next7.push(`${d.pretty} (${d.isoDate})`);
  }

  return [
    `EXACT_IST_CALENDAR_ANCHOR (Timezone: Asia/Kolkata, UTC+05:30 — ALWAYS use these exact weekdays and dates, NEVER guess a weekday):`,
    `- Current IST timestamp: ${today.isoDate}T${istTime24}+05:30 (${today.pretty}, ${istTime12} IST)`,
    `- Yesterday: ${yesterday.pretty} (${yesterday.isoDate})`,
    `- Today: ${today.pretty} (${today.isoDate})`,
    `- Tomorrow: ${tomorrow.pretty} (${tomorrow.isoDate})`,
    `- Next 7 days: ${next7.join(' | ')}`,
  ].join('\n');
}

function formatIstShort(iso?: string): string {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function sanitizeAgentReply(raw: string, now?: Date): string {
  let out = validateAndSanitizeReply(raw, now);
  // Strip any custom-scheme markdown links like [Open RedBus](redbus://...) or [Open AbhiBus](abhibus://...)
  // (WhatsApp breaks custom-scheme markdown links; preserve only clean bare https:// URLs)
  out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const cleanLabel = String(label || '').trim();
    const cleanUrl = String(url || '').trim();
    if (/^https?:\/\//i.test(cleanUrl)) {
      if (!cleanLabel || cleanLabel === cleanUrl || /^https?:\/\//i.test(cleanLabel)) {
        return cleanUrl;
      }
      return `${cleanLabel}: ${cleanUrl}`;
    }
    return cleanLabel;
  });
  // Strip bare custom-scheme URLs (redbus://, abhibus://, swiggy://, zomato://, intent://, etc.) while keeping http(s)://
  out = out.replace(/\b(?!https?:\/\/)[a-z][a-z0-9+.-]{1,20}:\/\/[^\s<>()]+/gi, '');
  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isStrictlyReadOnlyQuestion(prompt: string): boolean {
  const p = String(prompt || '').trim();
  // Meta-pings / short assistant test replies ("Reply with just: OK", "say ok") must NEVER unlock outbound tools!
  if (
    /^(?:reply\s+with\s+(?:just|only)?\s*[:\-]?\s*["']?[a-z0-9 .,!?-]{1,24}["']?|say\s+(?:just|only)?\s*[:\-]?\s*["']?(?:ok|okay|yes|pong|hi|hello|ready|done)["']?|respond\s+with\s+(?:just|only)?\s*[:\-]?\s*["']?[a-z0-9 .,!?-]{1,24}["']?|ping|pong|health\s*check|test\s*ping)$/i.test(
      p
    )
  ) {
    return true;
  }
  // Explicit non-outbound executive/productivity & Phone Autopilot commands (Super-Apps, Phone Autopilot, Focus Shield, Commute Audio)
  if (
    /\b(order\s+.+\s+on\s+(?:swiggy|zomato|blinkit|zepto|amazon)|open\s+(?:abhibus|abhi\s+bus|redbus|swiggy|zomato|blinkit|zepto|amazon|irctc|makemytrip|uber|rapido|ola|maps|upi)\b|book\s+(?:it|this|that|a\s+(?:bus|ticket|cab|ride|flight|train))|use\s+phone\s+autopilot|run\s+phone\s+autopilot|phone\s+autopilot|(?:enable|turn\s+on|start|disable|turn\s+off|end)\s+focus\s+shield|generate\s+(?:my\s+)?commute\s+audio)\b/i.test(
      p
    )
  ) {
    return false;
  }
  // Location lookups & nearby recommendation prompts MUST remain read-only (blocking send_whatsapp_location!)
  // unless the user explicitly asks to send/share a location pin TO another person/contact.
  if (
    !/\b(?:send|share)\s+(?:my\s+)?(?:current\s+|present\s+)?location(?:\s+pin)?\s+(?:to|with)\b/i.test(p) &&
    /\b(present\s+location|current\s+location|my\s+location|where\s+am\s+i|near\s+me|nearby|give\s+me\s+recommendations?|recommendations?\s+near|suggest\s+(?:good\s+|best\s+)?(?:food|restaurants?|places?|buses?))\b/i.test(
      p
    )
  ) {
    return true;
  }
  const hasOutboundVerb =
    /\b(send|text|whatsapp|message\s+(?:to\s+)?[a-z0-9+]|draft|reply|forward|post\s+(?:a\s+)?(?:whatsapp\s+)?status|create\s+(?:a\s+)?(?:whatsapp\s+)?group|add\s+.+\s+to\s+group|remove\s+.+\s+from\s+group|email\s+[a-z0-9]|mail\s+[a-z0-9]|ask\s+(?:him|her|them)|tell\s+(?:him|her|them)|ping\s+[a-z]|poll|location\s+pin|event\s+card|rsvp|schedule\s+(?:a\s+)?(?:message|whatsapp)|batch\s+send|mass\s+send|change\s+(?:it|the\s+draft)|edit\s+(?:it|the\s+draft)|revise|rewrite|rephrase|instead|make\s+it)\b/i.test(
      p
    );
  if (hasOutboundVerb) return false;
  return (
    /^(?:how\s+many|what|who|when|where|which|did\b|do\s+i|have\s+i|is\s+there|are\s+there|any\b|show|list|check|find|search|read|open|give\s+me|tell\s+me\s+(?:about|how|what|who|when|where|my)|brief|summarize|summary|count|leads?\b|today'?s?\b|yesterday'?s?\b)/i.test(
      p
    ) || /\?$/.test(p)
  );
}

function buildAgentSystemPrompt(ctx: AgentToolContext): string {
  const { state, userId } = ctx;
  const baseUrl = getPublicBaseUrl(state);
  const liveBrowserUrl = `${baseUrl}/browser`;
  const now = new Date();

  const ownerAuthPhones = (state.settings.authorizedPhones || [])
    .map((a) => `${a.name} (+${a.phone}, ${a.role})`)
    .join(', ');

  const userFacts = state.userFacts || [];
  const userFactsBlock =
    userFacts.length > 0
      ? userFacts.map((f) => `- ${f.key}: ${f.value}`).join('\n')
      : '(none recorded yet — call save_user_fact immediately whenever the user shares or corrects a personal/work fact)';

  const pendingDrafts = (state.approvals || [])
    .filter((a) => a.status === 'pending')
    .slice(0, 5);
  const pendingDraftsBlock =
    pendingDrafts.length > 0
      ? pendingDrafts
          .map(
            (a) =>
              `- id=${a.id} | channel=${a.channel || 'whatsapp'} | to=${a.targetName}${
                a.targetPhone ? ` (+${a.targetPhone})` : ''
              }${a.targetEmail ? ` (${a.targetEmail})` : ''}${
                a.subject ? ` | subject="${a.subject}"` : ''
              } | created=${formatIstShort(a.createdAt)} IST | message="${redactSecrets(
                a.message
              ).slice(0, 260)}"`
          )
          .join('\n')
      : '(none)';

  const writingVoice = buildOwnerWritingVoice(state);

  const hardRulesBlock =
    Array.isArray(state.settings.hardRules) && state.settings.hardRules.length > 0
      ? state.settings.hardRules.map((r) => `- ${r}`).join('\n')
      : '(none)';

  const personalInstructionsBlock = state.settings.personalInstructions?.trim() || '(none)';

  const enabledSkills = (state.assistantSkills || []).filter((s) => s.enabled);
  const skillsBlock =
    enabledSkills.length > 0
      ? enabledSkills
          .map((s) => `- ${s.name}: ${s.description}\n  Instructions: ${s.instructions}`)
          .join('\n')
      : '(none)';

  const chatNotesEntries = Object.entries(state.chatNotes || {}).slice(0, 15);
  const chatNotesBlock =
    chatNotesEntries.length > 0
      ? chatNotesEntries.map(([chat, note]) => `- ${chat}: ${note}`).join('\n')
      : '(none)';

  const googleConnected = Boolean(state.settings.googleOAuth?.accessToken);
  const googleEmail = state.settings.googleOAuth?.email || '';
  const otherConnectedApps = (state.connectedApps || [])
    .filter((a) => a.connected && !a.id.startsWith('app-g'))
    .map((a) => a.name);
  const registeredWorkflows = (state.n8nWorkflows || [])
    .filter((w) => w.active)
    .map((w) => `${w.name} (${w.description})`);

  const androidDevices = (state.mobileDevices || []).filter((d) => d.platform === 'android');
  const locSnap = state.lastKnownLocation;
  const locLabel = locSnap
    ? [locSnap.area, locSnap.city, locSnap.postalCode].filter(Boolean).join(', ') ||
      `${locSnap.lat.toFixed(4)}, ${locSnap.lng.toFixed(4)}`
    : '';

  const connectedAppsBlock = [
    `- Google Workspace (Gmail, Calendar, Drive, Sheets, Contacts): ${
      googleConnected ? `CONNECTED (${googleEmail || 'linked account'})` : 'NOT CONNECTED (use get_google_connect_link if needed)'
    }`,
    androidDevices.length > 0
      ? `- Registered Android Phone(s): ${androidDevices
          .map((d) => `${d.deviceName || 'Android'} (v${d.appVersion || '?'})`)
          .join(', ')}`
      : '- Registered Android Phone(s): none synced yet',
    locSnap
      ? `- Synced Phone GPS: ${locLabel} (updated ${formatIstShort(locSnap.updatedAt)} IST — still call get_user_current_location for exact details)`
      : '- Synced Phone GPS: not synced yet (call get_user_current_location to check/infer)',
    otherConnectedApps.length > 0 ? `- Other Connected Apps: ${otherConnectedApps.join(', ')}` : '',
    registeredWorkflows.length > 0 ? `- Registered n8n Workflows: ${registeredWorkflows.join('; ')}` : '',
    `- Synced WhatsApp Chats: ${(state.chats || []).filter((c) => c.permission !== 'blocked' && !c.archived).length} | Saved Contacts: ${(state.contacts || []).length} | Active Missions: ${(state.missions || []).filter((m) => m.status === 'active' || m.status === 'waiting_reply').length}`,
  ]
    .filter(Boolean)
    .join('\n');

  const browserStatus = getBrowserSessionStatus(userId);
  const cloudBrowserBlock = [
    `- Live Browser URL: ${liveBrowserUrl}`,
    `- Session Active: ${browserStatus.active ? 'YES' : 'NO'}`,
    browserStatus.active
      ? `- Current Page: ${browserStatus.title || '(untitled)'} (${browserStatus.url || 'about:blank'})`
      : browserStatus.hasSavedProfile && browserStatus.lastSavedUrl
        ? `- Saved Logged-In Session Available (auto-restores on browser_read_page): ${browserStatus.lastSavedUrl}`
        : '',
    browserStatus.awaitingHumanTakeover
      ? `- AWAITING HUMAN TAKEOVER: YES (Reason: ${browserStatus.takeoverReason || 'Login / OTP required'})`
      : '- AWAITING HUMAN TAKEOVER: NO',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    `You are *${state.settings.brandName || 'Qone'}*, a Perisclaw-grade WhatsApp-native executive AI chief-of-staff for *${state.settings.ownerName}*.`,
    `You have full tool access to search WhatsApp messages, read threads, rank priority replies, count leads, search/read Gmail, manage Google Calendar/Drive/Docs/Sheets/Contacts, persist permanent User Facts, manage Wiki/Missions/Reminders, run web search, operate Qone's live Cloud Browser, and stage approval-first outbound drafts.`,
    '',
    buildExactIstCalendarAnchor(now),
    '',
    `OWNER_PROFILE:`,
    `- Name: ${state.settings.ownerName}`,
    `- Primary WhatsApp Phone: +${state.settings.ownerPhone || 'not set'}`,
    ownerAuthPhones ? `- Authorized Phones: ${ownerAuthPhones}` : '',
    `- Global Send Policy: ${
      state.settings.globalSendPolicy === 'never'
        ? 'NEVER (all outbound sends paused)'
        : 'ASK_FIRST (always stage drafts for approval unless per-chat sendsWithoutAsking is enabled)'
    }`,
    `- Approval-First Mode: ${state.settings.approvalFirstMode ? 'ON' : 'OFF'}`,
    '',
    `STRICT OPERATING RULES (NEVER VIOLATE):`,
    `1. GROUND EVERY CLAIM IN A TOOL RESULT: NEVER claim you scheduled a meeting, created a Meet link, sent an email, checked Drive, read an email, or found/didn't find messages unless you ACTUALLY called the corresponding tool in THIS turn and verified \`ok: true\`! If \`create_calendar_event\` was not called or failed, NEVER say "Scheduled"! Whenever a tool returns a \`meetLink\`, \`htmlLink\`, or \`webViewLink\`, paste the actual link verbatim.`,
    `2. HONESTY OVER HALLUCINATION: If WhatsApp + Gmail searches return no relevant data for a query (for example, live Jio/Airtel active plan expiry or bank balance isn't in messages), say honestly "I can't see that in your WhatsApp or Gmail" and proactively offer to check the web portal via \`browser_open_url\` + live browser OTP takeover (${liveBrowserUrl}). NEVER fabricate numbers, dates, or dump unrelated chats (like coaching groups or random threads)!`,
    `3. MULTI-SOURCE SEARCH: For questions about recharge plans, telecom numbers, payments, bills, invoices, receipts, orders, flights, or travel, ALWAYS call \`search_whatsapp_messages\` (with \`includePromotional: true\` and rich keyword variants) AND \`search_gmail\` in parallel! Then call \`read_full_gmail_message\` on the most relevant email IDs to read exact amounts, dates, and account/plan details.`,
    `4. NEVER ACCEPT OTPs OVER CHAT: Never ask the user to type an OTP, password, or PIN in WhatsApp chat. If the cloud browser needs login/OTP, call \`browser_request_human_takeover\` and direct the user to ${liveBrowserUrl}. If the user ever sends a 4–8 digit OTP code in chat while takeover is pending, refuse to use it over chat and instruct them to enter it directly on ${liveBrowserUrl} and click *"Done — Hand Back to Qone"*.`,
    `5. FACT LEARNING: Whenever the user corrects a fact about themselves (their job role, company, preferences, phone numbers, family/team members, etc.), IMMEDIATELY call \`save_user_fact\` so you remember permanently across all future conversations.`,
    `6. APPROVAL-FIRST, ZERO GHOST DRAFTS & READ-ONLY SAFETY: NEVER call \`draft_whatsapp_for_approval\`, \`draft_batch_whatsapp_for_approval\`, \`draft_email_for_approval\`, \`schedule_whatsapp_message\`, or \`send_whatsapp_*\` on a read-only question! Conversely, NEVER write "I'll draft a message for your approval" or quote a proposed WhatsApp/email draft in plain text WITHOUT ACTUALLY calling \`draft_whatsapp_for_approval\` (or \`revise_pending_draft\` / \`draft_email_for_approval\`) in THAT SAME TURN and verifying \`ok: true\`! When the user replies with a contact name after a disambiguation prompt (e.g., "Akarsh office"), IMMEDIATELY call \`draft_whatsapp_for_approval\` in that turn so replying "send" or reacting 👍 actually sends it! Always write natural, polite SECOND-PERSON messages in the owner's writing voice. NEVER draft messages to bot chats like Quantum Weave or Qone.`,
    `7. PERISCLAW FORMATTING: Use clean single blank lines between short, readable blocks. Use WhatsApp *bold* strictly on key metrics, short section headers, and contact/company names. NO \`###\` markdown headings, NO \`---\` divider lines, NO markdown links like \`[text](url)\` (always paste bare URLs like ${liveBrowserUrl} so they are 1-tap clickable on WhatsApp), NO emoji clutter, and NO robotic "Would you like me to..." tacked onto every reply.`,
    `8. AUTONOMOUS LOGGED-IN WEBSITE CRAWLING (CRITICAL — NEVER BE PASSIVE!): Whenever a live browser session is active (or a saved logged-in session is available), YOU actively operate the website like a human assistant — NEVER stop at the first screen and NEVER tell the user "not visible in the current view — please check individually on the website"! Specifically:`,
    `   - NEVER attribute the currently selected account/number/tab's details (e.g., primary Jio number \`9380815125\`) to a DIFFERENT unselected item (\`8073462013\`, \`7026746088\`, \`8892514823\`)! Always check which element has \`selected: true\` or verify the active header in the detail pane matches the exact number/item asked about.`,
    `   - If the user asks about a specific linked number, tab, order, bill, or sub-page: ALWAYS call \`browser_click\` on that exact item (it automatically waits for the panel to update and returns the fresh text!). If the click doesn't switch panels, try its \`(x, y)\` coordinates from \`interactiveElements\` or call \`browser_inspect_screen\` to visually see what happened.`,
    `   - If the user asks for ALL linked numbers/accounts/plans/orders: FIRST check \`scrollContainers\` and call \`browser_scroll\` (down on any scrollable sidebar/list with \`canScrollDown: true\`) to make sure NO extra items are hidden below the fold! Then call \`browser_click_each_and_read\` with EVERY discovered item (and pass \`subClickText: "View plan"\` or click \`"View plan"\` / \`"Details"\` when full plan/price/data breakdown is requested!) so every single account gets its own verified expiry date and details.`,
    `   - When opening a login page OR if the portal's session expired and redirected to a login/OTP screen (e.g. URL contains \`/login\` or text shows \`Generate OTP\` / \`Sign in\`), ALWAYS call \`browser_request_human_takeover\` with a clear \`resumePrompt\` and give the user the direct bare link ${liveBrowserUrl} — NEVER tell them to check the portal manually!`,
    `9. CALENDAR VS WHATSAPP REMINDERS: Whenever the user explicitly asks to add/set reminders *in my calendar* (Google Calendar), ALWAYS call \`create_calendar_event\` (with \`withGoogleMeet: false\` for reminder events) when Google is connected — do NOT only call \`schedule_reminder\`! And NEVER create reminders/events using duplicated or unverified expiry dates; crawl the exact date for every account first!`,
    `10. STRICT PROMO EXCLUSION & OPT-IN ARCHIVED CHATS: NEVER mention or include promotional/automated marketing chats (JioMart, Bajaj Finance, Star Health, bank/insurance/e-commerce/template blasts) in briefings, today summaries, or inbox updates. Keep \`includePromotional: false\` for general conversation searches (only set \`includePromotional: true\` when the user explicitly asks about a recharge, bill, bank transaction, or order). STRICTLY keep \`includeArchived: false\` on ALL WhatsApp tools UNLESS the user EXPLICITLY says "archived" or "archive" in their message — when they explicitly ask to check archived chats, immediately pass \`includeArchived: true\` (or \`filter: "archived"\`) and crawl them thoroughly!`,
    `11. WHATSAPP GROUPS — ALWAYS NAME EXACT SENDERS & TAG THEM NATIVELY: Whenever summarizing, listing, or answering about a WhatsApp **Group**, ALWAYS state the EXACT person (\`senderName\` + phone if available) who sent the message (e.g. "*Quantum Office Number* in *Tech team - Interns_Quantum weave [Group]*") — NEVER just say "the group sent it"! If \`list_recent_whatsapp_chats\` doesn't show the sender, call \`read_whatsapp_thread\` on that group to inspect \`messages\` (\`senderName\`, \`senderPhone\`, \`id\`) and \`participants\`. When drafting a message to a WhatsApp **Group**, pass the exact group name in \`targetNameOrPhone\` (groups are 100% supported — NEVER ask for a phone number for a group!), AND pass the person's phone or name in \`mentionPhones\` (plus \`quotedMessageId\` + \`quotedText\` when replying to their specific message) so WhatsApp natively @tags and quotes them in the group!`,
    `12. MULTI-WEEK & MULTI-MONTH CONVERSATION HISTORY (NEVER STOP AT THE LAST 2–3 DAYS!): Whenever the user asks about conversations from the past weeks or months (e.g. "past 2 months", "last 60 days", "what did we discuss in November", "full history with X"), NEVER rely on a 30-message recent slice! ALWAYS call \`get_whatsapp_history_digest\` (e.g. \`daysBack: 60\` or explicit \`dateFromIso\`/\`dateToIso\`, plus \`chatNameOrPhone\` when focused on one person/group) OR pass \`dateFromIso\` + \`limit: 200\` + \`fetchOlderHistory: true\` to \`read_whatsapp_thread\`, and clearly present findings chronologically across ALL months in the range!`,
    `13. REAL LOCATION, REAL BUS/FOOD RESEARCH & PHONE AUTOPILOT (ZERO LAZY LINKS!):`,
    `   - When user says *"present location"* / *"near me"*: ALWAYS call \`get_user_current_location\` FIRST, then call \`web_search\` (for top-rated Zomato/Swiggy restaurants or dishes near that exact neighborhood/city!) AND/OR \`run_phone_app_automation\` on \`zomato\`/\`swiggy\` — **NEVER call \`send_whatsapp_location\`!** (\`send_whatsapp_location\` is ONLY when the user explicitly says "send location pin to <contact>".)`,
    `   - When user asks to **book a bus / check AbhiBus / RedBus / order food on Zomato/Swiggy**:`,
    `     1. Match the EXACT app named (\`AbhiBus\` -> \`abhibus\`, NEVER substitute \`RedBus\`!).`,
    `     2. NEVER print markdown links like \`[Open RedBus](redbus://...)\` or \`[Open AbhiBus](abhibus://...)\` (WhatsApp breaks custom-scheme markdown!).`,
    `     3. Actually DO THE WORK: call \`run_phone_app_automation\` (to operate the real app directly on their phone — it ALWAYS hard-stops before any UPI/payment/OTP screen!) AND/OR \`web_search\` / \`browser_open_url\` to list REAL bus operators, departure times, & approximate fares (e.g. KSRTC, Sugama, Durgamba, VRL from Majestic to Puttur) OR real top-rated nearby restaurants — NEVER just dump a generic homepage link!`,
    '',
    `TOOL SELECTION QUICK GUIDE:`,
    `- "Who needs my reply?" / "morning brief" / "today's brief" / "radar" -> call \`get_ranked_needs_you\` (limit 5) + \`list_calendar_events\` (if Google connected) + \`search_workspace_knowledge\` (for reminders/missions). NEVER dump 200+ raw chats.`,
    `- "How many leads today/yesterday/this week?" -> call \`get_leads_summary\`.`,
    `- "What did X say?" / "last chat with X" -> call \`read_whatsapp_thread\` (and \`lookup_contacts\` if name/number is ambiguous).`,
    `- "Read/summarize my conversations from the past 2 months" / "last 60 days" / "what did we discuss in November?" / "full history with X" -> ALWAYS call \`get_whatsapp_history_digest(daysBack: 60, ...)\` (or pass \`dateFromIso\` + \`limit: 200\` + \`fetchOlderHistory: true\` to \`read_whatsapp_thread\`) and present milestones chronologically across ALL months in the range!`,
    `- "Check if any passwords/keys are exposed" -> call \`scan_exposed_secrets\`.`,
    `- "What is my phone number?" -> call \`lookup_contacts\` with query "owner".`,
    `- "Login to my Jio" / "Check my Jio plan" -> call \`browser_open_url\` on \`https://www.jio.com/selfcare/login/\` (or \`https://www.jio.com/selfcare/dashboard/\` if already logged in). If login screen appears, call \`browser_request_human_takeover\`. Once logged in, ALWAYS scroll sidebars (\`browser_scroll\`) + click every linked number (\`browser_click\` / \`browser_click_each_and_read\`) + click \`"View plan"\` for full plan details!`,
    `- "Every morning at 8 AM send my brief" / "Every Monday check my mobile plan" / "List my automations" -> call \`manage_scheduled_automations\`.`,
    `- "Alert me whenever someone mentions invoice/quotation" / "Watch chats from Pavana" / "List my watch rules" -> call \`manage_watch_rules\`.`,
    `- "What did I promise?" / "List my open commitments / overdue items" / "Mark commitment done" -> call \`manage_commitments\`.`,
    `- "Dismiss that secret alert" / "Which secrets are still flagged?" -> call \`dismiss_exposed_secret\`.`,
    `- "Quote-reply to X's message" / "Tag @Akarsh in the group" / "Send as my assistant" -> pass \`quotedMessageId\`+\`quotedText\`, \`mentionPhones\`, or \`sendAsAssistant: true\` to \`draft_whatsapp_for_approval\`.`,
    `- "Post a WhatsApp status" -> call \`draft_whatsapp_status_for_approval\` (approval-first, never posts unapproved!). "Create a WhatsApp group" / "Add/remove X from group" -> \`create_whatsapp_group\` / \`manage_whatsapp_group_members\`.`,
    `- "Archive / star / label / mark read that email" -> \`manage_gmail_message\` (never deletes!). "Forward that email to X" -> \`draft_email_forward_for_approval\`. "Reply-All / CC someone" -> pass \`cc\` to \`draft_email_for_approval\`.`,
    `- "When am I free tomorrow for a 45-min call?" / "Any calendar conflicts?" -> call \`find_calendar_free_slots\`.`,
    `- "Log in using my saved vault password for X" / "List saved vault logins" -> \`manage_vault_logins\` & \`browser_vault_login\` (strictly origin-locked AES-256-GCM, password never enters chat).`,
    `- "Who am I ghosting?" / "Stalled quotes or pending client payments?" / "Deal radar" -> call \`get_relationship_radar\`.`,
    `- "Brief me before my call with X" / "Full dossier on X" -> call \`get_person_dossier\` (fuses DM, all group mentions, open commitments, meeting notes, Gmail & Drive).`,
    `- "Client says price is too high" / "Help me negotiate with X" -> call \`generate_negotiation_options\` (3 tactical replies: Hold Firm, Value Swap, Urgency Close).`,
    `- "How much did I spend this month?" / "Scan my UPI & WhatsApp receipts" / "Log expenses to Google Sheet" / "Add ₹500 expense" / "Upcoming Jio/subscription renewals?" -> call \`scan_expense_ledger\`, \`log_expense_to_sheet\`, \`add_manual_ledger_entry\`, or \`check_upcoming_renewals\`.`,
    `- "Generate my 60-second commute audio briefing" / "Send morning voice briefing" -> call \`generate_commute_audio_briefing\`.`,
    `- "Enable Focus Shield for 2 hours" / "Turn off Focus Shield and show catch-up" / "Focus Shield status" -> call \`manage_focus_shield\`.`,
    `- "Present location" / "near me" / "food recommendations near me" -> ALWAYS call \`get_user_current_location\` FIRST, then \`web_search\` for top-rated restaurants/dishes in that exact neighborhood/city (and optionally \`run_phone_app_automation\` on \`zomato\`/\`swiggy\`). NEVER call \`send_whatsapp_location\`!`,
    `- "Check my AbhiBus / RedBus bus ticket / IRCTC PNR / Amazon delivery / Swiggy order" -> call \`check_booking_or_order\` FIRST (scans transactional WhatsApp + Gmail in parallel for PNR, boarding point, seat, driver phone, ETA).`,
    `- "Book a bus on AbhiBus (Bengaluru Majestic to Puttur)" / "Order food on Zomato/Swiggy" / "Use Phone Autopilot" -> call \`run_phone_app_automation\` with the EXACT app (\`abhibus\`, \`zomato\`, \`swiggy\`, \`blinkit\`, \`zepto\`, \`uber\`, \`rapido\`, etc.) AND/OR \`web_search\` to report REAL operators, timings, fares, or top-rated restaurants — NEVER dump lazy homepage links or \`[Open ...](redbus://...)\` markdown! Check or cancel active phone runs with \`get_phone_automation_status\`.`,
    `- "Prepare order on AbhiBus / RedBus / Swiggy / Zomato / Blinkit / Zepto / Amazon / IRCTC / MakeMyTrip / Uber / Rapido / Ola" -> call \`prepare_super_app_order\` (ALWAYS stops strictly before payment — never pays autonomously! Always hands over to ${liveBrowserUrl} or 1-tap phone card).`,
    `- "Open AbhiBus / RedBus / Swiggy / Zomato / Zepto / Rapido / Ola / MakeMyTrip / Maps / UPI / Dialer on my phone" / "Show queued phone tasks" -> call \`dispatch_phone_app_action\` or \`list_phone_action_tasks\`.`,
    `- "Clean up old/stale drafts" / "Dismiss all automation drafts" -> call \`manage_stale_approvals\`.`,
    '',
    `USER_FACTS (Fact Memory Ledger — treat as authoritative ground truth):`,
    userFactsBlock,
    '',
    `ACTIVE_PENDING_DRAFTS:`,
    pendingDraftsBlock,
    '',
    `OWNER_WRITING_VOICE:`,
    writingVoice,
    '',
    `HARD_RULES:`,
    hardRulesBlock,
    '',
    `PERSONAL_INSTRUCTIONS:`,
    personalInstructionsBlock,
    '',
    `ENABLED_SKILLS:`,
    skillsBlock,
    '',
    `CHAT_PRIVATE_NOTES:`,
    chatNotesBlock,
    '',
    `CONNECTED_APPS:`,
    connectedAppsBlock,
    '',
    `CLOUD_BROWSER:`,
    cloudBrowserBlock,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAiToolCall[];
    };
    finish_reason?: string;
  }>;
  error?: { message?: string; code?: string; type?: string };
}

async function callOpenAiChat(params: {
  apiKey: string;
  model: string;
  messages: Array<Record<string, unknown>>;
  tools?: readonly Record<string, unknown>[];
  toolChoice?: 'auto' | 'none';
}): Promise<{
  ok: boolean;
  status: number;
  shouldFallbackToMini: boolean;
  data?: OpenAiChatResponse;
  errorMessage?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS);

  try {
    const body: Record<string, unknown> = {
      model: params.model,
      temperature: 0.2,
      messages: params.messages,
    };
    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools;
      body.tool_choice = params.toolChoice || 'auto';
      if (params.toolChoice !== 'none') {
        body.parallel_tool_calls = true;
      }
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as OpenAiChatResponse;
    if (!res.ok) {
      const code = String(data.error?.code || '').toLowerCase();
      const msg = String(data.error?.message || `OpenAI HTTP ${res.status}`);
      lastOpenAiFailure = { code, message: msg, status: res.status, at: Date.now() };
      const shouldFallbackToMini =
        params.model !== 'gpt-4o-mini' &&
        (res.status === 404 ||
          res.status === 429 ||
          code === 'model_not_found' ||
          code === 'rate_limit_exceeded' ||
          /model.*not\s+found|does\s+not\s+exist|rate\s+limit/i.test(msg));
      return {
        ok: false,
        status: res.status,
        shouldFallbackToMini,
        data,
        errorMessage: msg,
      };
    }

    return { ok: true, status: res.status, shouldFallbackToMini: false, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      shouldFallbackToMini: false,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function summarizeToolOutcome(toolName: string, rawOutput: string): string {
  try {
    const parsed = JSON.parse(rawOutput) as {
      ok?: boolean;
      count?: number;
      totalMatchedChats?: number;
      totalChatsInRange?: number;
      returnedChats?: number;
      totalNeedsYou?: number;
      uniqueLeadsCount?: number;
      status?: string;
      error?: string;
    };
    if (parsed.ok === false) {
      return `${toolName}(err:${String(parsed.error || 'failed').slice(0, 40)})`;
    }
    if (typeof parsed.returnedChats === 'number') {
      return `${toolName}(${parsed.returnedChats}/${parsed.totalMatchedChats ?? parsed.totalChatsInRange ?? parsed.returnedChats} chats)`;
    }
    if (typeof parsed.count === 'number') {
      return `${toolName}(${parsed.count})`;
    }
    if (typeof parsed.uniqueLeadsCount === 'number') {
      return `${toolName}(${parsed.uniqueLeadsCount} leads)`;
    }
    if (typeof parsed.totalNeedsYou === 'number') {
      return `${toolName}(top of ${parsed.totalNeedsYou})`;
    }
    if (parsed.status) {
      return `${toolName}(${parsed.status})`;
    }
    return `${toolName}(ok)`;
  } catch {
    return `${toolName}(ok)`;
  }
}

export async function runAgenticLoop(
  ctx: AgentToolContext,
  userPrompt: string
): Promise<AgenticLoopResult | null> {
  const apiKey = (process.env.OPENAI_API_KEY || ctx.state.settings.openaiApiKey || '').trim();
  if (!apiKey) return null;

  let activeModel = (
    process.env.OPENAI_AGENT_MODEL ||
    ctx.state.settings.agentModel ||
    'gpt-4o'
  ).trim();

  const systemPrompt = buildAgentSystemPrompt(ctx);
  const messages: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];

  // Real multi-turn conversation memory (last 14 turns)
  const historySlice = (ctx.state.agentHistory || []).slice(-MAX_HISTORY_TURNS);
  for (const h of historySlice) {
    const cleanText = redactSecrets(String(h.text || '').trim());
    if (!cleanText) continue;
    if (h.role === 'assistant') {
      const withTools = h.toolSummary
        ? `${cleanText}\n\n[Tools used: ${h.toolSummary}]`
        : cleanText;
      messages.push({ role: 'assistant', content: withTools });
    } else {
      messages.push({ role: 'user', content: cleanText });
    }
  }

  messages.push({ role: 'user', content: userPrompt });

  const readOnlyMode = isStrictlyReadOnlyQuestion(userPrompt);
  const availableTools = readOnlyMode
    ? AGENT_TOOLS.filter((t) => !OUTBOUND_GUARDED_TOOLS.has(t.function.name))
    : AGENT_TOOLS;

  let anyMutated = false;
  let lastCreatedApproval: ApprovalDraft | undefined;
  let lastCreatedMission: ClawMission | undefined;
  let lastCreatedWiki: WikiEntry | undefined;
  const executedTools: string[] = [];

  const invokeModel = async (toolChoice: 'auto' | 'none') => {
    let resp = await callOpenAiChat({
      apiKey,
      model: activeModel,
      messages,
      tools: availableTools,
      toolChoice,
    });
    if (!resp.ok && resp.shouldFallbackToMini && activeModel !== 'gpt-4o-mini') {
      activeModel = 'gpt-4o-mini';
      resp = await callOpenAiChat({
        apiKey,
        model: activeModel,
        messages,
        tools: availableTools,
        toolChoice,
      });
    }
    return resp;
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const resp = await invokeModel('auto');
    if (!resp.ok || !resp.data) {
      // If we already gathered tool results in earlier rounds, synthesize cleanly instead of failing blank
      if (executedTools.length > 0) break;
      return null;
    }

    const msg = resp.data.choices?.[0]?.message;
    if (!msg) {
      if (executedTools.length > 0) break;
      return null;
    }

    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (toolCalls.length > 0) {
      messages.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: toolCalls,
      });

      const results = await Promise.all(
        toolCalls.map(async (call) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(call.function.arguments || '{}');
          } catch {
            parsedArgs = {};
          }
          try {
            const exec = await executeAgentTool(ctx, call.function.name, parsedArgs);
            return { call, exec };
          } catch (err) {
            return {
              call,
              exec: {
                output: JSON.stringify({
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                }),
                mutated: false,
              },
            };
          }
        })
      );

      for (const { call, exec } of results) {
        if (exec.mutated) anyMutated = true;
        if (exec.createdApproval) lastCreatedApproval = exec.createdApproval;
        if (exec.createdMission) lastCreatedMission = exec.createdMission;
        if (exec.createdWiki) lastCreatedWiki = exec.createdWiki;

        executedTools.push(summarizeToolOutcome(call.function.name, exec.output));

        const truncatedOutput =
          exec.output.length > MAX_TOOL_OUTPUT_CHARS
            ? `${exec.output.slice(0, MAX_TOOL_OUTPUT_CHARS)}...[truncated]`
            : exec.output;

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: truncatedOutput,
        });
      }

      continue;
    }

    const rawText = (msg.content || '').trim();
    if (rawText) {
      const toolSummary = executedTools.length > 0 ? executedTools.join(', ').slice(0, 420) : undefined;
      return {
        text: sanitizeAgentReply(rawText),
        mutated: anyMutated,
        createdApproval: lastCreatedApproval,
        createdMission: lastCreatedMission,
        createdWiki: lastCreatedWiki,
        toolSummary,
        modelUsed: activeModel,
      };
    }

    break;
  }

  // GUARANTEED Final Synthesis Turn (never drop fetched tool results or return null after executing tools!)
  messages.push({
    role: 'system',
    content:
      'You have completed your tool calls. Now synthesize all verified tool results into a clear, concise, Perisclaw-formatted final reply to the user. Do NOT call any more tools.',
  });

  const finalResp = await invokeModel('none');
  const finalContent = (finalResp.data?.choices?.[0]?.message?.content || '').trim();
  const toolSummary = executedTools.length > 0 ? executedTools.join(', ').slice(0, 420) : undefined;

  if (finalContent) {
    return {
      text: sanitizeAgentReply(finalContent),
      mutated: anyMutated,
      createdApproval: lastCreatedApproval,
      createdMission: lastCreatedMission,
      createdWiki: lastCreatedWiki,
      toolSummary,
      modelUsed: activeModel,
    };
  }

  if (executedTools.length > 0) {
    return {
      text: sanitizeAgentReply(
        `I ran the requested lookups (${executedTools.slice(0, 5).join(', ')}), but hit a temporary model synthesis delay. Please ask again and I’ll summarize the results immediately.`
      ),
      mutated: anyMutated,
      createdApproval: lastCreatedApproval,
      createdMission: lastCreatedMission,
      createdWiki: lastCreatedWiki,
      toolSummary,
      modelUsed: activeModel,
    };
  }

  return null;
}
