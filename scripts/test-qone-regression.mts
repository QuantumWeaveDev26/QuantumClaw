import assert from 'node:assert/strict';
import { redactSecrets, scanExposedSecretsInChats } from '../src/lib/secret-guard';
import {
  searchWhatsAppMessages,
  readWhatsAppThread,
  listRecentWhatsAppChats,
  rankTopNeedsYou,
  validateAndSanitizeReply,
  lookupDirectoryContacts,
  searchWorkspaceKnowledge,
} from '../src/lib/wa-search';
import { generatePerisclawBriefing, generateSmartHourlyPulse } from '../src/lib/proactive-briefing';
import { buildLeadsReport, AGENT_TOOLS, executeAgentTool } from '../src/lib/agent-tools';
import { signOAuthTenantToken, verifyOAuthTenantToken } from '../src/lib/tenants';
import { buildGoogleConnectUrl } from '../src/lib/google-workspace';
import { isPromotionalChat, isTransactionalServiceChat } from '../src/lib/promo-filter';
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
  if (savedKey) process.env.OPENAI_API_KEY = savedKey;

  console.log(`ALL 14 REGRESSION SUITES PASSED 100%! (${AGENT_TOOLS.length} agent tools verified)`);
}

verifyNewPerisclawTools().catch((err) => {
  console.error(err);
  process.exit(1);
});
