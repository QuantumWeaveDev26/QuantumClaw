import assert from 'node:assert/strict';
import { redactSecrets, scanExposedSecretsInChats } from '../src/lib/secret-guard';
import {
  searchWhatsAppMessages,
  readWhatsAppThread,
  buildWhatsAppHistoryDigest,
  listRecentWhatsAppChats,
  rankTopNeedsYou,
  validateAndSanitizeReply,
  lookupDirectoryContacts,
  searchWorkspaceKnowledge,
} from '../src/lib/wa-search';
import { generatePerisclawBriefing, generateSmartHourlyPulse } from '../src/lib/proactive-briefing';
import {
  buildLeadsReport,
  AGENT_TOOLS,
  OUTBOUND_GUARDED_TOOLS,
  executeAgentTool,
} from '../src/lib/agent-tools';
import { signOAuthTenantToken, verifyOAuthTenantToken } from '../src/lib/tenants';
import {
  buildGoogleConnectUrl,
  computeFreeSlotsAndConflicts,
  GOOGLE_SCOPES,
} from '../src/lib/google-workspace';
import { isPromotionalChat, isTransactionalServiceChat } from '../src/lib/promo-filter';
import {
  autoCloseResolvedCommitments,
  buildApproachingDeadlineNudges,
  getActiveExposedSecretWarnings,
  syncCrossDayCommitments,
} from '../src/lib/commitment-tracker';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  normalizeVaultOrigin,
} from '../src/lib/vault-crypto';
import { runQuantumClawAgent } from '../src/lib/agent-brain';
import type { ClawWorkspace } from '../src/lib/types';

// 1. Secret Redaction
const leaked =
  'Email --->> admin@brandmintai.io\nPassword -->> Bm-pgdvxhGMDRjMqT9a\nkey: sk-proj-hXBx763NInKgM8oL1234567890abcdef';
const clean = redactSecrets(leaked);
assert(!clean.includes('Bm-pgdvxhGMDRjMqT9a'), 'Password must be redacted');
assert(!clean.includes('sk-proj-hXBx763NInKgM8oL'), 'OpenAI key must be redacted');
assert(clean.includes('[REDACTED_SECRET]'), 'Redacted marker expected');
assert(
  redactSecrets('Plan Rs 399 valid until 30 Dec for +919380815125').includes('399'),
  'Must keep normal rupee/phone text'
);

// 2. Weekday Sanitizer & Markdown Strip
const monday = new Date('2026-12-21T09:00:00+05:30');
const badReply = '### Today Summary\n---\nToday is Sun, 21 Dec 2026 and Tue 21 Dec.';
const fixedReply = validateAndSanitizeReply(badReply, monday);
assert(!fixedReply.includes('###'), 'No ### markdown headings');
assert(!fixedReply.includes('---'), 'No --- dividers');
assert(
  fixedReply.includes('Mon, 21 Dec') && fixedReply.includes('Mon 21 Dec'),
  'Wrong weekday must be corrected to Mon: ' + fixedReply
);

// 3. Full Realistic Workspace Fixture
const nowIso = new Date().toISOString();
const mockWs = {
  settings: {
    ownerName: 'Naveen Reddy',
    ownerPhone: '919380815125',
    brandName: 'Qone',
    timezone: 'Asia/Kolkata',
    orgId: 'org_test',
    memberSince: nowIso,
    personalInstructions: '',
    authorizedPhones: [],
    commandPrefix: '/Qone',
    approvalFirstMode: true,
    globalSendPolicy: 'ask_first',
    autoManageLabels: true,
    saveContactsPolicy: 'allow',
    excludeGroups: false,
    hardRules: [],
    morningBriefingEnabled: true,
    morningBriefingTimeIst: '08:00',
    aiProvider: 'auto',
  },
  contacts: [{ name: 'Pavana Office', phone: '919110847894', email: 'pavana@brandmintai.io' }],
  chats: [
    {
      id: '919110847894',
      name: 'paaavz',
      phone: '919110847894',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: 'Can we connect on Amazon EC2 setup today?',
      lastTimestamp: nowIso,
      messages: [
        {
          id: 'm1',
          direction: 'outbound',
          body: 'Here is key sk-proj-ABCDEF1234567890ABCDEF123456',
          timestamp: '2026-12-20T05:00:00Z',
        },
        {
          id: 'm2',
          direction: 'inbound',
          body: 'Can we connect on Amazon EC2 setup today?',
          timestamp: nowIso,
        },
      ],
    },
    {
      id: 'jio1',
      name: 'MyJio',
      phone: '917000770007',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      isPromotional: true,
      triage: 'later',
      lastDirection: 'inbound',
      lastMessage: 'Your Jio Rs 399 plan for 9380815125 expires on 30 Dec 2026',
      lastTimestamp: '2026-12-20T08:00:00Z',
      messages: [
        {
          id: 'j1',
          direction: 'inbound',
          body: 'Your Jio Rs 399 plan for 9380815125 expires on 30 Dec 2026',
          timestamp: '2026-12-20T08:00:00Z',
        },
      ],
    },
    {
      id: 'hdfc1',
      name: 'HDFC Bank',
      phone: '917070022222',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      isPromotional: true,
      triage: 'later',
      lastDirection: 'inbound',
      lastMessage: 'Rs 25000 credited to your A/c XX5125 via UPI from Acme Corp',
      lastTimestamp: nowIso,
      messages: [
        {
          id: 'h1',
          direction: 'inbound',
          body: 'Rs 25000 credited to your A/c XX5125 via UPI from Acme Corp',
          timestamp: nowIso,
        },
      ],
    },
    {
      id: 'arch1',
      name: 'Secret Archived',
      phone: '919999999999',
      isGroup: false,
      permission: 'read_write',
      archived: true,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: 'Top secret recharge payment message',
      lastTimestamp: nowIso,
      messages: [
        {
          id: 'a1',
          direction: 'inbound',
          body: 'Top secret recharge payment message',
          timestamp: nowIso,
        },
      ],
    },
    {
      id: 'blk1',
      name: 'Blocked Person',
      phone: '918888888888',
      isGroup: false,
      permission: 'blocked',
      archived: false,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: 'Blocked recharge payment message',
      lastTimestamp: nowIso,
      messages: [
        {
          id: 'b1',
          direction: 'inbound',
          body: 'Blocked recharge payment message',
          timestamp: nowIso,
        },
      ],
    },
    {
      id: 'qw1',
      name: 'Quantum Weave',
      phone: '919187951538',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: 'New Lead Arrived!',
      lastTimestamp: nowIso,
      messages: [
        {
          id: 'l1',
          direction: 'inbound',
          body: '🔔 *New Lead Arrived!*\n👤 *Anita Telagar*\n📱 +919037824857\n🏷️ Campaign: *Growth_Partner*',
          timestamp: nowIso,
        },
        {
          id: 'l2',
          direction: 'inbound',
          body: '🔔 *New Lead Arrived!*\n👤 *Anita Repeat*\n📱 +919037824857\n🏷️ Campaign: *Growth_Partner*',
          timestamp: nowIso,
        },
        {
          id: 'l3',
          direction: 'inbound',
          body: '🔔 *New Lead Arrived!*\n👤 *Shiwani*\n📱 +919030371671\n🏷️ Campaign: *WhatsApp Business Live*',
          timestamp: nowIso,
        },
      ],
    },
  ],
  wiki: [],
  approvals: [],
  missions: [],
  automations: [],
  matters: [],
  meetingContexts: [],
  reminders: [],
  userFacts: [
    {
      id: 'f1',
      key: 'role',
      value: 'AI Full Stack Developer at BrandMint AI (employee, not owner)',
      source: 'user',
      updatedAt: nowIso,
    },
  ],
  teamDirectory: [],
  vaultLogins: [],
  connectedApps: [],
  mcpClients: [],
  assistantSkills: [],
  enabledSkillIds: [],
  savedSkills: {},
  agentHistory: [],
  updatedAt: nowIso,
} as unknown as ClawWorkspace;

// 4. Default search strictly EXCLUDES promo & archived; explicit flags opt in cleanly!
const defaultSearchNoPromo = searchWhatsAppMessages(mockWs, { queries: ['recharge', 'plan', 'expires', 'jio'] });
assert(!defaultSearchNoPromo.results.some((r) => r.chatName === 'MyJio'), 'Default search must exclude promo/service chats');
assert(!defaultSearchNoPromo.results.some((r) => r.chatName === 'Secret Archived'), 'NEVER read archived chats by default');
assert(!defaultSearchNoPromo.results.some((r) => r.chatName === 'Blocked Person'), 'NEVER read blocked chats');

const jioSearch = searchWhatsAppMessages(mockWs, {
  queries: ['recharge', 'plan', 'expires', 'jio'],
  includePromotional: true,
});
assert(jioSearch.results.some((r) => r.chatName === 'MyJio'), 'Explicit includePromotional=true must find MyJio recharge plan');
assert(!jioSearch.results.some((r) => r.chatName === 'Secret Archived'), 'Still exclude archived unless includeArchived=true');

const archSearch = searchWhatsAppMessages(mockWs, {
  queries: ['secret', 'recharge', 'payment'],
  includeArchived: true,
});
assert(archSearch.results.some((r) => r.chatName === 'Secret Archived'), 'Explicit includeArchived=true MUST crawl archived chats');
assert(!archSearch.results.some((r) => r.chatName === 'Blocked Person'), 'Blocked chats must stay blocked even with includeArchived=true');

const paySearch = searchWhatsAppMessages(mockWs, {
  queries: ['payment', 'credited', 'upi'],
  includePromotional: true,
});
assert(paySearch.results.some((r) => r.chatName === 'HDFC Bank'), 'Must find HDFC Bank credited payment with includePromotional=true');

// 5. Phonebook lookup resolves 'Pavana' -> 'paaavz' thread + redacts exposed OpenAI key!
const pavanaThread = readWhatsAppThread(mockWs, { chatIdOrNameOrPhone: 'Pavana' });
assert(pavanaThread.found && pavanaThread.messages?.length === 2, 'Must resolve Pavana via contacts phonebook to paaavz');
assert(!JSON.stringify(pavanaThread).includes('sk-proj-ABCDEF'), 'Thread reader must redact OpenAI key');

// 6. Contact directory lookup includes email & owner info
const dir = lookupDirectoryContacts(mockWs, 'Pavana');
assert(dir.contacts.some((c) => c.email === 'pavana@brandmintai.io'), 'Must return contact email');

// 7. Workspace knowledge search returns User Facts
const know = searchWorkspaceKnowledge(mockWs, { query: 'BrandMint', sources: ['user_facts'] });
assert(JSON.stringify(know).includes('AI Full Stack Developer'), 'Must search userFacts ledger');

// 8. Exposed secret scanner catches the leaked key cleanly
const secrets = scanExposedSecretsInChats(mockWs);
assert(secrets.length === 1 && secrets[0].chatName === 'paaavz', 'Must detect exposed secret in paaavz');

// 9. Top-5 Needs You excludes Jio, HDFC, Archived, Blocked, and Quantum Weave bot!
const topNeeds = rankTopNeedsYou(mockWs, 5);
assert(
  topNeeds.items.length === 1 && topNeeds.items[0].phone === '919110847894',
  'Top Needs You must only include real human Pavana/paaavz, got: ' + JSON.stringify(topNeeds.items)
);

// 10. Transactional detector, sticky-promo unsticking & Lead Deduplication
assert(isTransactionalServiceChat(mockWs.chats[1]), 'MyJio is transactional');
assert(isTransactionalServiceChat(mockWs.chats[2]), 'HDFC Bank is transactional');
assert(!isPromotionalChat(mockWs.chats[0], '919380815125'), 'Human Pavana chat must not be flagged promotional');
const leadRep = buildLeadsReport(mockWs, 'today');
const leadRepText = typeof leadRep === 'string' ? leadRep : leadRep.summary || JSON.stringify(leadRep);
assert(
  leadRepText.includes('2') && leadRepText.includes('3'),
  'Leads must dedupe 3 pings -> 2 unique leads: ' + leadRepText
);

// 11. Tool inventory & WhatsApp bold/link formatting + postpaid promo filter sanity checks
assert(AGENT_TOOLS.length >= 60, `Expected 60+ agent tools, got ${AGENT_TOOLS.length}`);
const toolNames = new Set(AGENT_TOOLS.map((t) => t.function.name));
assert(toolNames.has('disconnect_google_account'), 'Missing disconnect_google_account tool');
for (const reqBrowserTool of [
  'browser_open_url',
  'browser_read_page',
  'browser_click',
  'browser_click_each_and_read',
  'browser_scroll',
  'browser_inspect_screen',
  'browser_go_back',
  'browser_press_key',
  'browser_wait',
  'browser_fill',
  'browser_request_human_takeover',
]) {
  assert(toolNames.has(reqBrowserTool), `Missing required browser tool: ${reqBrowserTool}`);
}
assert(
  validateAndSanitizeReply('**Today Brief**: **2 leads**', monday) === '*Today Brief*: *2 leads*',
  'Double-asterisk bold must convert to WhatsApp single-asterisk *bold*'
);
assert(
  validateAndSanitizeReply('Open [Jio Login](https://qone.agentarjun.tech/browser)', monday) ===
    'Open Jio Login: https://qone.agentarjun.tech/browser',
  'Markdown links must convert to WhatsApp-clickable bare URLs'
);
assert(
  isPromotionalChat(
    {
      id: 'airtel-bill',
      name: 'Airtel Postpaid',
      phone: '919810012345',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      triage: 'later',
      lastDirection: 'inbound',
      lastMessage: 'Your Airtel Postpaid monthly statement is ready to view',
      lastTimestamp: nowIso,
      messages: [
        {
          id: 'ab1',
          direction: 'inbound',
          body: 'Your Airtel Postpaid monthly statement is ready to view',
          timestamp: nowIso,
        },
      ],
    },
    '919380815125'
  ),
  'Airtel Postpaid monthly statement must be filtered as promotional/automated'
);

// 12. Manage Scheduled Automations & Watch-and-Act Rules end-to-end tool lifecycle
async function verifyNewPerisclawTools() {
  const ctx = {
    state: mockWs,
    userId: 'default',
    senderName: 'Naveen Reddy',
    senderPhone: '919380815125',
    source: 'self_chat' as const,
  };

  const cAuto = await executeAgentTool(ctx, 'manage_scheduled_automations', {
    action: 'create',
    name: 'Weekly Jio Expiry Check',
    prompt: 'Check my Jio plan expiry dates',
    scheduleTimeIst: '09:00',
    days: ['Mon'],
  });
  assert(cAuto.mutated && JSON.parse(cAuto.output).ok, 'Create scheduled automation failed');

  const lAuto = await executeAgentTool(ctx, 'manage_scheduled_automations', { action: 'list' });
  assert(JSON.parse(lAuto.output).count === 1, 'List scheduled automations expected 1');

  const tAuto = await executeAgentTool(ctx, 'manage_scheduled_automations', {
    action: 'toggle',
    idOrName: 'Weekly Jio',
  });
  assert(JSON.parse(tAuto.output).automation.active === false, 'Toggle automation failed');

  const dAuto = await executeAgentTool(ctx, 'manage_scheduled_automations', {
    action: 'delete',
    idOrName: 'Weekly Jio',
  });
  assert(JSON.parse(dAuto.output).ok && mockWs.automations.length === 0, 'Delete automation failed');

  const cWatch = await executeAgentTool(ctx, 'manage_watch_rules', {
    action: 'create',
    name: 'Invoice Alert',
    triggerType: 'keyword',
    matchValue: 'invoice',
    actionType: 'auto_draft',
    replyHint: 'Thanks! Reviewing the invoice now.',
  });
  assert(cWatch.mutated && JSON.parse(cWatch.output).ok, 'Create watch rule failed');

  const lWatch = await executeAgentTool(ctx, 'manage_watch_rules', { action: 'list' });
  assert(JSON.parse(lWatch.output).count === 1, 'List watch rules expected 1');

  const tWatch = await executeAgentTool(ctx, 'manage_watch_rules', {
    action: 'toggle',
    idOrName: 'Invoice Alert',
  });
  assert(JSON.parse(tWatch.output).rule.active === false, 'Toggle watch rule failed');

  const dWatch = await executeAgentTool(ctx, 'manage_watch_rules', {
    action: 'delete',
    idOrName: 'Invoice Alert',
  });
  assert(JSON.parse(dWatch.output).ok && (mockWs.watchRules || []).length === 0, 'Delete watch rule failed');

  // 13. Multi-tenant OAuth token signing & strict isolation proof
  const ceoToken = signOAuthTenantToken('u_ceo_test123');
  assert(verifyOAuthTenantToken(ceoToken) === 'u_ceo_test123', 'Signed OAuth token must resolve to exact tenant');
  assert(verifyOAuthTenantToken(ceoToken + 'tamper') === null, 'Tampered OAuth token must be rejected (never default to owner)');
  assert(verifyOAuthTenantToken('') === null, 'Empty OAuth token must be rejected');
  const ceoUrl = buildGoogleConnectUrl(mockWs, 'https://qone.agentarjun.tech', 'u_ceo_test123');
  const parsedUrl = new URL(ceoUrl);
  assert(
    verifyOAuthTenantToken(parsedUrl.searchParams.get('t')) === 'u_ceo_test123',
    'buildGoogleConnectUrl must carry valid signed tenant token'
  );

  // 14. Real-world Indian Promo Filter (JioMart template, Bajaj Finance EMI, Star Health) + Opt-In Archive + Proactive Brief/Pulse
  const promoCases: ClawWorkspace['chats'] = [
    {
      id: '917977079770',
      name: '+917977079770',
      phone: '917977079770',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      isBusinessTemplate: true,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: '[Template message]',
      lastTimestamp: nowIso,
      messages: [
        { id: 'jm0', direction: 'outbound', body: 'Track Order', timestamp: '2026-12-01T08:00:00Z' },
        { id: 'jm1', direction: 'inbound', body: '[Template message]', isBusinessTemplate: true, timestamp: nowIso },
      ],
    },
    {
      id: '917666330044',
      name: '+917666330044',
      phone: '917666330044',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: 'Card Update! Dear Customer, your Insta EMI Card details are successfully updated. Ref ID: 166818408',
      lastTimestamp: nowIso,
      messages: [{ id: 'bf1', direction: 'inbound', body: 'Card Update! Dear Customer, your Insta EMI Card details are successfully updated. Ref ID: 166818408', timestamp: nowIso }],
    },
    {
      id: '918925996237',
      name: '+918925996237',
      phone: '918925996237',
      isGroup: false,
      permission: 'read_write',
      archived: false,
      triage: 'needs_you',
      lastDirection: 'inbound',
      lastMessage: 'Your Star Health Insurance quote is ready for your review. Tap below to review. Team STAR Health',
      lastTimestamp: nowIso,
      messages: [{ id: 'sh1', direction: 'inbound', body: 'Your Star Health Insurance quote is ready for your review. Tap below to review. Team STAR Health', timestamp: nowIso }],
    },
  ];
  for (const pc of promoCases) {
    assert(isPromotionalChat(pc, '919380815125'), `Promo bot must be filtered: ${pc.id} (${pc.lastMessage})`);
  }

  mockWs.chats.push(...promoCases);
  const allClean = listRecentWhatsAppChats(mockWs, { filter: 'all' });
  assert(!allClean.chats.some((c) => c.chatId === '917977079770' || c.chatId === '917666330044' || c.chatId === '918925996237'), 'listRecentWhatsAppChats(all) must exclude JioMart/Bajaj/Star Health');
  assert(!allClean.chats.some((c) => c.chatName === 'Secret Archived'), 'listRecentWhatsAppChats(all) must exclude archived');

  const archivedOnly = listRecentWhatsAppChats(mockWs, { filter: 'archived' });
  assert(archivedOnly.chats.some((c) => c.chatName === 'Secret Archived'), 'listRecentWhatsAppChats(archived) must list archived when explicitly asked');

  const archThreadBlockedByDefault = readWhatsAppThread(mockWs, { chatIdOrNameOrPhone: 'Secret Archived' });
  assert(!archThreadBlockedByDefault.found && archThreadBlockedByDefault.existsInArchived === true, 'readWhatsAppThread must ignore archived by default and set existsInArchived');
  const archThreadOptIn = readWhatsAppThread(mockWs, { chatIdOrNameOrPhone: 'Secret Archived', includeArchived: true });
  assert(archThreadOptIn.found && archThreadOptIn.archived === true, 'readWhatsAppThread(includeArchived:true) must crawl archived chat');

  // Verify proactive Morning Brief & Smart Hourly Pulse strictly exclude promo & archived chats (deterministic path without live OpenAI call)
  const savedKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const brief = await generatePerisclawBriefing({ state: mockWs, userId: 'owner', kind: 'morning' });
  assert(brief.text.includes('paaavz') && !brief.text.includes('Star Health') && !brief.text.includes('Insta EMI') && !brief.text.includes('Secret Archived'), 'Morning brief must include human Pavana and exclude promo/archived: ' + brief.text);

  const pulse1 = await generateSmartHourlyPulse({ state: mockWs, userId: 'owner' });
  assert(pulse1.shouldSend && Boolean(pulse1.text?.includes('paaavz')) && !pulse1.text?.includes('Star Health') && !pulse1.text?.includes('Secret Archived'), 'First hourly pulse must notify about fresh human chat only');
  const pulse2 = await generateSmartHourlyPulse({ state: mockWs, userId: 'owner' });
  assert(!pulse2.shouldSend, 'Second hourly pulse with no new messages must stay silent (zero spam)');

  // 15. Persistent Cross-Day Commitment & Deadline Tracker + Proactive Secret Warnings
  const commitAdd = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'manage_commitments',
    {
      action: 'add',
      title: 'Send revised Bengaluru quote to Pavana',
      contactName: 'paaavz',
      bucket: 'needs_you',
      dueAtIso: new Date(Date.now() + 45 * 60_000).toISOString(),
    }
  );
  const commitAddParsed = JSON.parse(commitAdd.output);
  assert(commitAddParsed.ok === true && commitAddParsed.commitment.id, 'manage_commitments(add) must succeed');

  const nudges = await buildApproachingDeadlineNudges(mockWs);
  assert(nudges.length >= 1 && nudges[0].text.includes('revised Bengaluru quote'), 'Approaching deadline nudge must fire within 2h window');
  assert(mockWs.approvals.some((a) => a.status === 'pending' && a.targetName === 'paaavz'), 'Deadline nudge must stage 👍 approval draft');

  // Auto-close resolution when owner replies substantively after commitment timestamp
  const pavChat = mockWs.chats.find((c) => c.name === 'paaavz')!;
  const addedMatter = mockWs.matters.find((m) => m.id === commitAddParsed.commitment.id)!;
  addedMatter.updatedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  pavChat.messages.push({
    id: 'pav-resolved',
    direction: 'outbound',
    body: 'Done, shared the revised Bengaluru quote PDF just now!',
    timestamp: new Date().toISOString(),
  });
  const closedNum = autoCloseResolvedCommitments(mockWs);
  assert(closedNum >= 1 && addedMatter.done === true, 'autoCloseResolvedCommitments must auto-close once owner replies substantively');

  // Deterministic cross-day sync without OpenAI key
  const syncRes = await syncCrossDayCommitments(mockWs, { force: true });
  assert(typeof syncRes.totalOpen === 'number', 'syncCrossDayCommitments deterministic fallback must succeed');

  // Proactive secret warnings + dismiss_exposed_secret
  const activeSecrets = getActiveExposedSecretWarnings(mockWs);
  assert(activeSecrets.length >= 1, 'Active exposed secret warning must be detected before dismissal');
  const dismissRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'dismiss_exposed_secret',
    { action: 'dismiss', fingerprintOrQuery: activeSecrets[0].secretId }
  );
  assert(JSON.parse(dismissRes.output).ok === true, 'dismiss_exposed_secret must acknowledge finding');
  assert(
    !getActiveExposedSecretWarnings(mockWs).some((w) => w.secretId === activeSecrets[0].secretId),
    'Dismissed secret finding must stay dismissed'
  );

  // 16. WhatsApp Power Actions (Quote-Reply, @Mentions, Send-as-Assistant, Status Draft, /stop, /ignore, Idempotency)
  const quoteDraftRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'draft_whatsapp_for_approval',
    {
      targetNameOrPhone: 'paaavz',
      message: 'Please share the updated deck when free.',
      userIntentQuote: 'reply as my assistant quoting Pavana',
      quotedMessageId: 'p1',
      quotedText: 'Can we talk today?',
      quotedFromMe: false,
      mentionPhones: ['919900112233'],
      sendAsAssistant: true,
    }
  );
  const quoteDraftData = JSON.parse(quoteDraftRes.output);
  assert(quoteDraftData.ok === true && quoteDraftData.sendAsAssistant === true, 'draft_whatsapp_for_approval must preserve sendAsAssistant');
  assert(quoteDraftData.message.toLowerCase().includes('assistant'), 'sendAsAssistant must clearly introduce Qone as assistant');
  assert(quoteDraftData.quotedMessageId === 'p1' && quoteDraftData.mentionPhones?.[0] === '919900112233', 'quote-reply and @mention metadata must be preserved on draft');

  const statusDraftRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'draft_whatsapp_status_for_approval',
    { text: 'Shipping Qone 100% Perisclaw parity today!', userIntentQuote: 'post a whatsapp status' }
  );
  const statusDraftData = JSON.parse(statusDraftRes.output);
  assert(statusDraftData.ok === true && statusDraftData.channel === 'whatsapp_status', 'Status update must be approval-first');
  assert(OUTBOUND_GUARDED_TOOLS.has('draft_whatsapp_status_for_approval'), 'Status draft must be outbound-guarded');

  // Outbound Send Idempotency Guard: pre-marking idempotencyKey prevents duplicate send
  const latestDraft = mockWs.approvals.find((a) => a.id === statusDraftData.draftId)!;
  mockWs.sentIdempotencyKeys = { [latestDraft.idempotencyKey || latestDraft.id]: nowIso };
  const idemRes = await runQuantumClawAgent({
    state: mockWs,
    prompt: `approve ${latestDraft.id}`,
    userId: 'owner',
    source: 'web_agent',
  });
  assert(idemRes.reply.toLowerCase().includes('duplicate send prevented'), 'Idempotency guard must block duplicate send: ' + idemRes.reply);

  // Instant /stop and /ignore commands
  const stopRes = await runQuantumClawAgent({
    state: mockWs,
    prompt: '/stop',
    userId: 'owner',
    source: 'web_agent',
  });
  assert(stopRes.reply.includes('*Stopped.*'), '/stop must clear pending items cleanly');
  const ignoreRes = await runQuantumClawAgent({
    state: mockWs,
    prompt: '/ignore paaavz',
    userId: 'owner',
    source: 'web_agent',
  });
  assert(ignoreRes.reply.includes('Ignored paaavz') && pavChat.permission === 'read_only' && pavChat.triage === 'later', '/ignore must silence chat cleanly');

  // 17. Gmail Triage + Reply-All CC + Calendar Free-Slot / Conflict Solver
  assert(GOOGLE_SCOPES.includes('https://www.googleapis.com/auth/gmail.modify'), 'GOOGLE_SCOPES must include gmail.modify');
  mockWs.settings.googleOAuth = {
    accessToken: 'fake-token',
    email: 'naveen@brandmintai.io',
    connectedAt: nowIso,
  };
  const ccEmailRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'draft_email_for_approval',
    {
      to: 'client@example.com',
      cc: ['ceo@brandmintai.io', 'ops@brandmintai.io'],
      subject: 'Proposal Follow-up',
      body: 'Hi team, following up on our discussion.',
      userIntentQuote: 'reply all to client',
    }
  );
  const ccEmailData = JSON.parse(ccEmailRes.output);
  assert(ccEmailData.ok === true && ccEmailData.cc?.length === 2, 'draft_email_for_approval must preserve CC recipients');

  const slotCalc = computeFreeSlotsAndConflicts(
    [
      {
        id: 'e1',
        summary: 'Product Standup',
        start: '2027-01-05T10:30:00+05:30',
        end: '2027-01-05T11:30:00+05:30',
      },
      {
        id: 'e2',
        summary: 'Overlapping Client Demo',
        start: '2027-01-05T11:00:00+05:30',
        end: '2027-01-05T12:00:00+05:30',
      },
      {
        id: 'e3',
        summary: 'Afternoon Sync',
        start: '2027-01-05T15:00:00+05:30',
        end: '2027-01-05T16:00:00+05:30',
      },
    ],
    {
      startDateIst: '2027-01-05',
      days: 1,
      durationMinutes: 30,
      workStartHourIst: 10,
      workEndHourIst: 19,
      nowMs: Date.parse('2027-01-05T08:00:00+05:30'),
    }
  );
  assert(slotCalc.conflicts.length === 1 && slotCalc.conflicts[0].eventA === 'Product Standup', 'Calendar conflict detector must spot overlapping events');
  assert(slotCalc.freeSlots.length === 3, `Expected 3 free windows (10-10:30, 12-15, 16-19), got ${slotCalc.freeSlots.length}`);

  // 18. AES-256-GCM Origin-Locked Vault Crypto & 70+ Tool Registry Check
  const sampleSecret = 'SuperSecret!BankPass#2026';
  const enc = encryptVaultSecret(sampleSecret);
  assert(enc.startsWith('v1:') && !enc.includes(sampleSecret), 'Encrypted vault secret must use v1 AES-256-GCM envelope and never contain plaintext');
  assert(decryptVaultSecret(enc) === sampleSecret, 'AES-256-GCM decrypt must round-trip exact secret');
  const tampered = enc.slice(0, -4) + 'AAAA';
  assert(decryptVaultSecret(tampered) === null, 'Tampered AES-256-GCM ciphertext must fail auth tag verification');
  assert(normalizeVaultOrigin('https://portal.jio.com/login?next=/plans') === 'https://portal.jio.com', 'normalizeVaultOrigin must lock strictly to scheme+host');
  assert(normalizeVaultOrigin('javascript:alert(1)') === null, 'normalizeVaultOrigin must reject non-http(s) schemes');

  mockWs.vaultLogins = [
    {
      id: 'v-1',
      alias: 'Zoho Books',
      origin: 'https://books.zoho.in',
      username: 'finance@brandmintai.io',
      passwordMasked: '••••••••',
      passwordEncrypted: enc,
      createdAt: nowIso,
    },
  ];
  const vaultListRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'manage_vault_logins',
    { action: 'list' }
  );
  assert(
    !vaultListRes.output.includes(sampleSecret) &&
      !vaultListRes.output.includes(enc) &&
      vaultListRes.output.includes('hasEncryptedSecret":true'),
    'manage_vault_logins(list) must NEVER leak plaintext or ciphertext passwords'
  );

  assert(
    AGENT_TOOLS.length >= 70,
    `Expected >= 70 Perisclaw-grade agent tools registered, got ${AGENT_TOOLS.length}`
  );

  // 19. WhatsApp Group Sender Resolution + Group Drafting + Native @Tag Mentions
  mockWs.contacts = [
    ...(mockWs.contacts || []),
    { name: 'Krishna', phone: '917019624634' },
    { name: 'Quantum Office Number', phone: '919187951539' },
  ];
  mockWs.chats.push({
    id: 'group-120363428753583434',
    name: 'Tech team - Interns_Quantum weave',
    phone: '',
    isGroup: true,
    participants: ['Krishna (+917019624634)', 'Quantum Office Number (+919187951539)', 'You'],
    permission: 'read_write',
    archived: false,
    triage: 'needs_you',
    lastDirection: 'inbound',
    lastMessage: 'https://www.litschool.in/ Take a look at this website.',
    lastTimestamp: nowIso,
    messages: [
      {
        id: 'grp-msg-1',
        direction: 'inbound',
        senderName: '+917019624634',
        senderPhone: '917019624634',
        body: 'https://www.litschool.in/ Take a look at this website.',
        timestamp: nowIso,
      },
    ],
  });

  const grpThread = readWhatsAppThread(mockWs, {
    chatIdOrNameOrPhone: 'Tech team - Interns_Quantum weave',
  });
  assert(
    grpThread.found &&
      grpThread.isGroup === true &&
      grpThread.participants?.length === 3 &&
      grpThread.messages?.[0]?.senderName === 'Krishna' &&
      grpThread.messages?.[0]?.senderPhone === '917019624634',
    'Group thread must resolve +917019624634 -> Krishna and include participants: ' +
      JSON.stringify(grpThread.messages?.[0])
  );

  const grpRecent = listRecentWhatsAppChats(mockWs, { filter: 'groups' });
  const techGrpSummary = grpRecent.chats.find((c) => c.chatId === 'group-120363428753583434');
  assert(
    techGrpSummary?.lastSenderName === 'Krishna' && techGrpSummary?.lastSenderPhone === '917019624634',
    'listRecentWhatsAppChats must expose lastSenderName & lastSenderPhone on groups'
  );

  const grpDraftRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'draft_whatsapp_for_approval',
    {
      targetNameOrPhone: 'Tech team - Interns_Quantum weave',
      message: 'Thanks @Krishna, checking out the LIT school website now!',
      userIntentQuote: 'draft a reply in Tech team group tagging Krishna',
      mentionPhones: ['Krishna'],
      quotedMessageId: 'grp-msg-1',
      quotedText: 'https://www.litschool.in/ Take a look at this website.',
    }
  );
  const grpDraftData = JSON.parse(grpDraftRes.output);
  assert(
    grpDraftData.ok === true &&
      grpDraftData.targetPhone === '120363428753583434@g.us' &&
      grpDraftData.mentionPhones?.[0] === '917019624634' &&
      grpDraftData.quotedMessageId === 'grp-msg-1',
    'Group drafting + @mention tagging must succeed with canonical @g.us JID: ' + grpDraftRes.output
  );

  // 20. Deep Multi-Month WhatsApp History Reader & Digest
  const multiMonthMessages: ClawWorkspace['chats'][number]['messages'] = [];
  // Build 120 realistic messages spanning 75 days across Oct, Nov, and Dec 2026
  // Anchor inside the last 74 days ending 2026-12-30 (Oct 18 -> Dec 30)
  const rangeStartMs = Date.parse('2026-10-18T09:00:00+05:30');
  const rangeEndMs = Date.parse('2026-12-30T18:00:00+05:30');
  const stepMs = Math.floor((rangeEndMs - rangeStartMs) / 119);
  for (let i = 0; i < 120; i++) {
    const tsIso = new Date(rangeStartMs + i * stepMs).toISOString();
    let body = i % 3 === 0 ? 'ok' : i % 3 === 1 ? 'noted' : `Routine check-in #${i + 1}`;
    // Place distinct milestones in Oct (idx 12), Nov (idx 58), and Dec (idx 104)
    if (i === 12) body = 'Oct: Signed Phase 1 MOU with enterprise client';
    if (i === 58) body = 'Nov: Delivered Bengaluru prototype ahead of schedule';
    if (i === 104) body = 'Dec: Final invoice approved for Rs 4.5 lakh';
    multiMonthMessages.push({
      id: `mm-${i + 1}`,
      direction: i % 2 === 0 ? 'inbound' : 'outbound',
      senderName: i % 2 === 0 ? 'Abhilash Bro Office' : 'Naveen Reddy',
      senderPhone: i % 2 === 0 ? '919845011223' : '919380815125',
      body,
      timestamp: tsIso,
    });
  }

  mockWs.chats.push({
    id: '919845011223',
    name: 'Abhilash Bro Office',
    phone: '919845011223',
    isGroup: false,
    permission: 'read_write',
    archived: false,
    triage: 'waiting',
    lastDirection: 'outbound',
    lastMessage: multiMonthMessages[multiMonthMessages.length - 1].body,
    lastTimestamp: multiMonthMessages[multiMonthMessages.length - 1].timestamp,
    messages: multiMonthMessages,
  });

  // Also add an older Oct/Nov message to the Tech team group so group digest verifies sender resolution
  const techGroupChat = mockWs.chats.find((c) => c.id === 'group-120363428753583434')!;
  techGroupChat.messages.unshift(
    {
      id: 'grp-msg-oct',
      direction: 'inbound',
      senderName: '+919187951539',
      senderPhone: '919187951539',
      body: 'Oct: Kicked off sprint architecture review in Tech team',
      timestamp: '2026-10-22T10:30:00+05:30',
    },
    {
      id: 'grp-msg-nov',
      direction: 'inbound',
      senderName: '+917019624634',
      senderPhone: '917019624634',
      body: 'Nov: Completed staging deployment for Quantum Weave portal',
      timestamp: '2026-11-18T14:15:00+05:30',
    }
  );

  // 20a. readWhatsAppThread with 75-day dateFromIso & limit=30 MUST sample across Oct, Nov, and Dec!
  const deepThread = readWhatsAppThread(mockWs, {
    chatIdOrNameOrPhone: 'Abhilash Bro Office',
    dateFromIso: '2026-10-17',
    dateToIso: '2026-12-31',
    limit: 30,
  });
  assert(
    deepThread.found &&
      deepThread.totalMessages === 120 &&
      deepThread.returnedMessages === 30 &&
      deepThread.sampledAcrossRange === true &&
      Boolean(deepThread.oldestSyncedTimestamp) &&
      Boolean(deepThread.oldestSyncedTimestampIst) &&
      Boolean(deepThread.newestSyncedTimestampIst),
    'readWhatsAppThread must set sampledAcrossRange=true & synced timestamps: ' +
      JSON.stringify({
        total: deepThread.totalMessages,
        returned: deepThread.returnedMessages,
        sampled: deepThread.sampledAcrossRange,
      })
  );
  const deepBodies = (deepThread.messages || []).map((m) => m.body).join('\n');
  assert(
    deepBodies.includes('Oct: Signed Phase 1 MOU') &&
      deepBodies.includes('Nov: Delivered Bengaluru prototype') &&
      deepBodies.includes('Dec: Final invoice approved'),
    'readWhatsAppThread(dateFromIso, limit: 30) MUST surface Oct, Nov, and Dec milestones (never slice(-30)!): ' +
      deepBodies
  );

  // Verify wildcard date-range search spreads across the window too
  const wildcardDateSearch = searchWhatsAppMessages(mockWs, {
    queries: [],
    senderFilter: 'Abhilash Bro Office',
    dateFromIso: '2026-10-17',
    dateToIso: '2026-12-31',
    maxMessagesPerChat: 20,
  });
  const abhilashSearchHit = wildcardDateSearch.results.find(
    (r) => r.chatName === 'Abhilash Bro Office'
  );
  const abhilashSearchBodies = (abhilashSearchHit?.matches || []).map((m) => m.body).join('\n');
  assert(
    abhilashSearchBodies.includes('Oct: Signed Phase 1 MOU') &&
      abhilashSearchBodies.includes('Nov: Delivered Bengaluru prototype') &&
      abhilashSearchBodies.includes('Dec: Final invoice approved'),
    'searchWhatsAppMessages wildcard date scan must spread across all 3 months'
  );

  // 20b. buildWhatsAppHistoryDigest(daysBack: 75) covers all 3 months, resolves group senders, excludes promo & archived
  const digest = buildWhatsAppHistoryDigest(mockWs, { daysBack: 75 });
  const abhilashDigest = digest.chats.find((c) => c.chatName === 'Abhilash Bro Office');
  assert(
    Boolean(abhilashDigest) &&
      abhilashDigest!.messagesInRange === 120 &&
      abhilashDigest!.monthlyCounts.length === 3 &&
      abhilashDigest!.monthlyBreakdown.includes('Oct 2026') &&
      abhilashDigest!.monthlyBreakdown.includes('Nov 2026') &&
      abhilashDigest!.monthlyBreakdown.includes('Dec 2026'),
    'buildWhatsAppHistoryDigest must return monthly counts for Oct, Nov, and Dec 2026: ' +
      JSON.stringify(abhilashDigest?.monthlyBreakdown)
  );
  const abhilashDigestBodies = abhilashDigest!.keyExcerpts.map((e) => e.body).join('\n');
  assert(
    abhilashDigestBodies.includes('Oct: Signed Phase 1 MOU') &&
      abhilashDigestBodies.includes('Nov: Delivered Bengaluru prototype') &&
      abhilashDigestBodies.includes('Dec: Final invoice approved'),
    'Digest keyExcerpts must surface substantive milestones from every month: ' + abhilashDigestBodies
  );

  const techGroupDigest = digest.chats.find((c) => c.chatId === 'group-120363428753583434');
  assert(
    Boolean(techGroupDigest) &&
      Boolean(techGroupDigest!.topSenders?.some((s) => s.name === 'Krishna')) &&
      Boolean(techGroupDigest!.topSenders?.some((s) => s.name === 'Quantum Office Number')),
    'Digest must include resolved group sender names: ' + JSON.stringify(techGroupDigest?.topSenders)
  );

  assert(
    !digest.chats.some(
      (c) =>
        c.chatName === 'MyJio' ||
        c.chatName === 'HDFC Bank' ||
        c.chatName === 'Secret Archived' ||
        c.chatName === 'Blocked Person' ||
        c.chatId === '917977079770' ||
        c.chatId === '917666330044' ||
        c.chatId === '918925996237'
    ),
    'buildWhatsAppHistoryDigest must strictly exclude promo, archived, and blocked chats'
  );

  // 20c. executeAgentTool(..., 'get_whatsapp_history_digest', { daysBack: 75 }) + tool count >= 71
  const digestToolRes = await executeAgentTool(
    { state: mockWs, userId: 'owner', source: 'web_agent' },
    'get_whatsapp_history_digest',
    { daysBack: 75 }
  );
  const digestToolParsed = JSON.parse(digestToolRes.output);
  assert(
    digestToolParsed.ok === true &&
      digestToolParsed.totalMessagesInRange >= 120 &&
      digestToolParsed.chats.some((c: { chatName: string }) => c.chatName === 'Abhilash Bro Office'),
    'executeAgentTool(get_whatsapp_history_digest) must return ok: true with multi-month chats'
  );
  assert(
    AGENT_TOOLS.length >= 71,
    `Expected >= 71 agent tools (including get_whatsapp_history_digest), got ${AGENT_TOOLS.length}`
  );
  assert(
    AGENT_TOOLS.some((t) => t.function.name === 'get_whatsapp_history_digest'),
    'AGENT_TOOLS must include get_whatsapp_history_digest'
  );

  if (savedKey) process.env.OPENAI_API_KEY = savedKey;

  console.log(`ALL 20 REGRESSION SUITES PASSED 100%! (${AGENT_TOOLS.length} agent tools verified)`);
}

verifyNewPerisclawTools().catch((err) => {
  console.error(err);
  process.exit(1);
});
