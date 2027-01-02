import fs from 'fs';
import {
  ApprovalDraft,
  ClawMission,
  ClawWorkspace,
  WikiEntry,
} from './types';
import { isPromotionalChat } from './promo-filter';
import { buildWhatsAppHistoryDigest, rankTopNeedsYou, validateAndSanitizeReply } from './wa-search';
import { redactSecrets } from './secret-guard';
import { browserCompleteHumanTakeover, getBrowserSessionStatus } from './cloud-browser';
import {
  buildGoogleConnectUrl,
  disconnectGoogleAccount,
  fetchRecentGoogleMeetTranscripts,
  listGoogleContacts,
  sendGmailMessage,
} from './google-workspace';
import { uploadAndSendMetaCloudMedia } from './meta-cloud-wa';
import {
  buildProposalPdfFromContext,
  delegateCommitmentsToTeam,
  formatPostMeetingActionCard,
  ingestMeetingContext,
} from './meeting-context';
import {
  activateFocusShield,
  callWorkerEndpoint,
  deactivateFocusShield,
  dispatchWhatsAppSend,
  findMatchingChat,
  getPublicBaseUrl,
  normalizeDigits,
  normalizeWhatsAppPhone,
  type SendDispatchResult,
} from './agent-tools';
import { buildRelationshipRadar } from './relationship-radar';
import { buildPersonDossier } from './person-dossier';
import { generateCommuteAudioBriefing } from './commute-briefing';
import { getLastOpenAiFailureReason, runAgenticLoop, sanitizeAgentReply } from './agent-engine';

export { dispatchWhatsAppSend };
export type { SendDispatchResult };

function recordUsageTurn(state: ClawWorkspace, feature: string) {
  const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (!state.usage) {
    state.usage = {
      dateIst: todayIst,
      turnsToday: 0,
      dailyLimit: 500,
      byFeature: {},
      last7Days: [],
    };
  }
  if (state.usage.dateIst !== todayIst) {
    state.usage.last7Days = [
      ...(state.usage.last7Days || []),
      { dateIst: state.usage.dateIst, turns: state.usage.turnsToday },
    ].slice(-7);
    state.usage.dateIst = todayIst;
    state.usage.turnsToday = 0;
  }
  state.usage.turnsToday++;
  state.usage.byFeature[feature] = (state.usage.byFeature[feature] || 0) + 1;
}

function formatIstNow(): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}

function formatIstTimestamp(iso?: string): string {
  if (!iso) return 'unknown time';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function buildCommitmentRadar(state: ClawWorkspace): string {
  const ranked = rankTopNeedsYou(state, 5);
  const activeChats = (state.chats || []).filter(
    (c) => c && c.permission !== 'blocked' && !c.archived && !isPromotionalChat(c, state.settings.ownerPhone)
  );
  const waiting = activeChats.filter((c) => c.triage === 'waiting' && !c.taskDone);
  const later = activeChats.filter((c) => c.triage === 'later');
  const pendingApprovals = (state.approvals || []).filter((a) => a.status === 'pending');

  const lines: string[] = [
    `*${state.settings.brandName} — Commitment Radar*`,
    `_${formatIstNow()} IST_`,
    '',
    ranked.totalNeedsYou > ranked.returned
      ? `*Needs You — Top ${ranked.returned} Priority (of ${ranked.totalNeedsYou})*`
      : `*Needs You (${ranked.returned})*`,
  ];

  if (ranked.items.length === 0) {
    lines.push('• Clear — no human chats urgently waiting on your reply.');
  } else {
    ranked.items.forEach((item, idx) => {
      const note = item.commitmentNote ? ` — ${item.commitmentNote}` : '';
      const snippet = item.lastMessage ? ` ("${item.lastMessage.slice(0, 90)}")` : '';
      lines.push(`${idx + 1}. *${item.chatName}*${note}${snippet}`);
    });
  }

  lines.push('', `*Waiting On Others (${waiting.length})*`);
  if (waiting.length === 0) {
    lines.push('• None currently waiting.');
  } else {
    for (const c of waiting.slice(0, 5)) {
      const detail = redactSecrets(c.commitmentNote || c.lastMessage || '').slice(0, 85);
      lines.push(`• *${c.name}*${detail ? ` — ${detail}` : ''}`);
    }
  }

  lines.push('', `*Parked:* ${later.length} • *Pending Approvals:* ${pendingApprovals.length}`);
  if (pendingApprovals.length > 0) {
    const latest = pendingApprovals[0];
    lines.push(
      `Latest draft to *${latest.targetName}*: "${redactSecrets(latest.message).slice(0, 90)}" (reply *send* or *reject*)`
    );
  }

  return validateAndSanitizeReply(lines.join('\n'));
}

export function buildMorningBriefing(state: ClawWorkspace): string {
  const ranked = rankTopNeedsYou(state, 5);
  const activeChats = (state.chats || []).filter(
    (c) => c && c.permission !== 'blocked' && !c.archived && !isPromotionalChat(c, state.settings.ownerPhone)
  );
  const waiting = activeChats.filter((c) => c.triage === 'waiting' && !c.taskDone);
  const later = activeChats.filter((c) => c.triage === 'later');
  const pendingApprovals = (state.approvals || []).filter((a) => a.status === 'pending');
  const activeMissions = (state.missions || []).filter(
    (m) => m.status === 'active' || m.status === 'waiting_reply' || m.status === 'escalated'
  );

  const lines: string[] = [
    `*Good Morning, ${state.settings.ownerName}*`,
    `_${formatIstNow()} IST_`,
    '',
    ranked.totalNeedsYou > ranked.returned
      ? `*1. Top ${ranked.returned} Replies Needed (of ${ranked.totalNeedsYou})*`
      : `*1. Needs Your Reply (${ranked.returned})*`,
  ];

  if (ranked.items.length === 0) {
    lines.push('• Inbox zero on priority human chats.');
  } else {
    ranked.items.forEach((item, idx) => {
      const detail = item.commitmentNote || item.lastMessage || 'Follow up needed';
      lines.push(`${idx + 1}. *${item.chatName}*: ${detail.slice(0, 100)}`);
    });
  }

  lines.push('', `*2. Waiting / Commitments (${waiting.length})*`);
  if (waiting.length === 0) {
    lines.push('• No open commitments waiting on others.');
  } else {
    for (const c of waiting.slice(0, 5)) {
      lines.push(
        `• *${c.name}*: ${redactSecrets(c.commitmentNote || c.lastMessage || 'Awaiting response').slice(0, 90)}`
      );
    }
  }

  if (pendingApprovals.length > 0) {
    lines.push('', `*3. Pending Drafts (${pendingApprovals.length})*`);
    for (const a of pendingApprovals.slice(0, 4)) {
      lines.push(`• To *${a.targetName}*: "${redactSecrets(a.message).slice(0, 85)}"`);
    }
  }

  if (activeMissions.length > 0) {
    lines.push('', `*4. Active Missions (${activeMissions.length})*`);
    for (const m of activeMissions.slice(0, 5)) {
      lines.push(`• *${m.title}* [${m.status}] — ${m.targetName || 'Unassigned'} (Due: ${m.deadlineIst || 'TBD'})`);
    }
  }

  lines.push(
    '',
    `_Parked: ${later.length} • Wiki: ${(state.wiki || []).length} • Active Skills: ${
      (state.assistantSkills || []).filter((s) => s.enabled).length
    }_`
  );

  return validateAndSanitizeReply(lines.join('\n'));
}

async function callGemini(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.3 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callSarvam(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'sarvam-m',
        reasoning_effort: 'low',
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callFallbackLlm(
  state: ClawWorkspace,
  userPrompt: string
): Promise<{ text: string; provider: 'gemini' | 'sarvam' } | null> {
  const geminiKey = (state.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
  const sarvamKey = (state.settings.sarvamApiKey || process.env.SARVAM_API_KEY || '').trim();
  if (!geminiKey && !sarvamKey) return null;

  const ranked = rankTopNeedsYou(state, 5);
  const facts = (state.userFacts || [])
    .map((f) => `- ${f.key}: ${redactSecrets(f.value)}`)
    .join('\n');
  const topNeeds = ranked.items
    .map((it) => `- ${it.chatName}: ${redactSecrets(it.lastMessage).slice(0, 120)}`)
    .join('\n');

  const systemPrompt = [
    `You are ${state.settings.brandName}, an executive AI assistant for ${state.settings.ownerName}.`,
    `Current IST time: ${formatIstNow()} IST.`,
    `Be concise, honest, and Perisclaw-formatted (*bold* for key terms, no ### headings, no --- lines).`,
    `Note: Tool-calling is only available when OPENAI_API_KEY is active. Never fabricate Gmail, Calendar, Drive, or live portal results.`,
    facts ? `USER_FACTS:\n${facts}` : '',
    topNeeds ? `TOP_PRIORITY_CHATS:\n${topNeeds}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const order: ('gemini' | 'sarvam')[] =
    state.settings.aiProvider === 'sarvam' ? ['sarvam', 'gemini'] : ['gemini', 'sarvam'];

  for (const provider of order) {
    if (provider === 'gemini' && geminiKey) {
      const text = await callGemini(geminiKey, systemPrompt, redactSecrets(userPrompt));
      if (text) return { text: sanitizeAgentReply(text), provider: 'gemini' };
    }
    if (provider === 'sarvam' && sarvamKey) {
      const text = await callSarvam(sarvamKey, systemPrompt, redactSecrets(userPrompt));
      if (text) return { text: sanitizeAgentReply(text), provider: 'sarvam' };
    }
  }
  return null;
}

async function callOptionalN8nRouter(
  prompt: string,
  state: ClawWorkspace
): Promise<string | null> {
  if (process.env.N8N_ROUTER_ENABLED !== 'true') return null;
  const url = (process.env.N8N_ROUTER_WEBHOOK_URL || '').trim();
  if (!url || url.toLowerCase() === 'off' || url.toLowerCase() === 'disabled') return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, ownerName: state.settings.ownerName }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { ok?: boolean; reply?: string } | null;
    if (!data || data.ok === false || !data.reply?.trim()) return null;
    return sanitizeAgentReply(data.reply.trim());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface RunAgentParams {
  prompt: string;
  senderName?: string;
  senderPhone?: string;
  source?: 'self_chat' | 'mission' | 'automation' | 'web_agent';
  userId?: string;
  state: ClawWorkspace;
}

export interface RunAgentResult {
  reply: string;
  provider: 'openai' | 'gemini' | 'sarvam' | 'local';
  createdApproval?: ApprovalDraft;
  createdMission?: ClawMission;
  createdWiki?: WikiEntry;
  approvedDraft?: ApprovalDraft;
  rejectedDraft?: ApprovalDraft;
  toolSummary?: string;
  mutated: boolean;
}

export async function runQuantumClawAgent(params: RunAgentParams): Promise<RunAgentResult> {
  const { state, source = 'web_agent', userId = 'owner' } = params;
  const prefix = (state.settings.commandPrefix || '/Qone').trim();

  let cleanPrompt = (params.prompt || '').trim();
  if (prefix && cleanPrompt.toLowerCase().startsWith(prefix.toLowerCase())) {
    cleanPrompt = cleanPrompt.slice(prefix.length).trim();
  }

  const lower = cleanPrompt.toLowerCase();
  const now = new Date().toISOString();
  const openaiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  const hasOpenAiKey = Boolean(openaiKey);
  recordUsageTurn(state, source === 'automation' ? 'automations' : 'chat_replies');

  // -------------------------------------------------------------------------
  // LAYER 1: Deterministic Safety, Approval & Control Fast-Paths
  // -------------------------------------------------------------------------

  // 0a. SECURITY GUARDRAIL: Refuse OTP codes sent in chat while Cloud Browser takeover is active!
  const browserStatus = getBrowserSessionStatus(userId);
  if (
    browserStatus.awaitingHumanTakeover &&
    /^(?:(?:my\s+)?otp(?:\s+is|\s*[:\-])?\s*)?\d{4,8}$/i.test(cleanPrompt)
  ) {
    const liveBrowserUrl = `${getPublicBaseUrl(state)}/browser`;
    return {
      reply: [
        `For your security, I never accept or type OTP codes sent over WhatsApp chat.`,
        '',
        `Please enter the OTP directly on your live browser screen:`,
        liveBrowserUrl,
        '',
        `Once logged in, click *"Done — Hand Back to Qone"* and I’ll immediately read the page and send you the answer here.`,
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 0b. Welcome / Setup Interview
  if (
    /^(hello|start\s+setup|setup)$/i.test(cleanPrompt) ||
    (source === 'self_chat' && /^(hi|hey|hello!|hi!)$/i.test(cleanPrompt))
  ) {
    const connectedCount = state.connectedApps.filter((a) => a.connected).length;
    return {
      reply: [
        `*Welcome to ${state.settings.brandName}* — your WhatsApp-native Executive Assistant.`,
        '',
        `Let’s set up your workspace together, *one quick step at a time*:`,
        '1. *Name* — what I should call you',
        '2. *Timezone* — for morning briefings & reminders',
        '3. *Priority & Ignore rules* — VIP chats vs personal chats to ignore',
        '4. *Connected Apps* — Gmail, Google Calendar, Drive, Sheets & Contacts',
        '',
        `*Step 1 of 4 — Your Name:*`,
        `Right now I have you saved as *${state.settings.ownerName}* (Timezone: _${
          state.settings.timezone || 'Asia/Kolkata'
        }_, Connected Apps: _${connectedCount}_).`,
        'Reply with your preferred name (or say *keep* to move to Step 2).',
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 1. Approve pending draft
  const latestPendingDraft = (state.approvals || []).find((a) => a.status === 'pending');
  const hasRecentPendingDraft = Boolean(
    latestPendingDraft &&
      Date.now() - Date.parse(latestPendingDraft.createdAt || '0') < 15 * 60 * 1000
  );
  if (
    /^(approve|send|send\s+it|yes\s*send|👍|✅|ok\s*send)(\s+([a-z0-9_-]+))?$/i.test(cleanPrompt) ||
    (hasRecentPendingDraft && /^(yes|y|ok|okay|confirm|go\s+ahead|sure|do\s+it)$/i.test(cleanPrompt))
  ) {
    if (state.settings.globalSendPolicy === 'never') {
      return {
        reply:
          'Sending is paused in Permissions. Say *"resume sending"* to re-enable outbound delivery.',
        provider: 'local',
        mutated: false,
      };
    }

    const idMatch = cleanPrompt.match(/^(?:approve|send)\s+([a-z0-9_-]+)$/i);
    const targetId = idMatch?.[1];
    const draft = targetId
      ? state.approvals.find((a) => a.status === 'pending' && a.id === targetId)
      : state.approvals.find((a) => a.status === 'pending');

    if (!draft) {
      return {
        reply: 'No pending approval drafts right now.',
        provider: 'local',
        mutated: false,
      };
    }

    // Outbound Send Idempotency Guard: prevent duplicate delivery on retry or double-tap
    const idemKey = draft.idempotencyKey || draft.id;
    if (!state.sentIdempotencyKeys || typeof state.sentIdempotencyKeys !== 'object') {
      state.sentIdempotencyKeys = {};
    }
    if (state.sentIdempotencyKeys[idemKey]) {
      draft.status = 'approved_sent';
      draft.resolvedAt = draft.resolvedAt || now;
      return {
        reply: `Already sent earlier to *${draft.targetName}* — duplicate send prevented.`,
        provider: 'local',
        approvedDraft: draft,
        mutated: true,
      };
    }

    let sendRes: SendDispatchResult;
    if (draft.channel === 'email' && draft.targetEmail) {
      const pdfAttachment =
        draft.attachmentPath && fs.existsSync(draft.attachmentPath)
          ? {
              fileName: draft.attachmentName || 'Proposal.pdf',
              mimeType: 'application/pdf',
              buffer: fs.readFileSync(draft.attachmentPath),
            }
          : undefined;
      sendRes = await sendGmailMessage(
        state,
        {
          to: draft.targetEmail,
          cc: draft.cc,
          subject: draft.subject || 'Message from Qone',
          body: draft.message,
          threadId: draft.threadId,
          inReplyTo: draft.inReplyTo,
          attachment: pdfAttachment,
        },
        userId
      );
    } else if (draft.channel === 'whatsapp_status') {
      const statusRes = await callWorkerEndpoint(
        'post-status',
        { userId, text: draft.message },
        20000
      );
      sendRes = { ok: statusRes.ok, error: statusRes.error };
    } else if (
      draft.channel === 'whatsapp_batch' &&
      Array.isArray(draft.targetPhones) &&
      draft.targetPhones.length > 0
    ) {
      const batchRes = await callWorkerEndpoint(
        'send-batch',
        { userId, targets: draft.targetPhones, message: draft.message },
        60000
      );
      sendRes = { ok: batchRes.ok, error: batchRes.error };
    } else if (draft.attachmentPath && fs.existsSync(draft.attachmentPath)) {
      const base64 = fs.readFileSync(draft.attachmentPath).toString('base64');
      const docRes = await callWorkerEndpoint(
        'send-document',
        {
          userId,
          phone: draft.targetPhone,
          base64,
          fileName: draft.attachmentName || 'Proposal.pdf',
          mimetype: 'application/pdf',
          caption: draft.message,
        },
        30000
      );
      sendRes = { ok: docRes.ok, error: docRes.error };
    } else {
      sendRes = await dispatchWhatsAppSend(draft.targetPhone, draft.message, userId, {
        mentionPhones: draft.mentionPhones,
        quotedMessageId: draft.quotedMessageId,
        quotedText: draft.quotedText,
        quotedFromMe: draft.quotedFromMe,
      });
    }

    draft.resolvedAt = now;
    if (sendRes.ok) {
      draft.status = 'approved_sent';
      draft.error = undefined;
      state.sentIdempotencyKeys[idemKey] = now;
      const idemKeys = Object.keys(state.sentIdempotencyKeys);
      if (idemKeys.length > 250) {
        for (const oldKey of idemKeys.slice(0, idemKeys.length - 250)) {
          delete state.sentIdempotencyKeys[oldKey];
        }
      }
      const targetDesc =
        draft.channel === 'email' && draft.targetEmail
          ? `email *${draft.targetEmail}*${draft.cc?.length ? ` (CC: ${draft.cc.join(', ')})` : ''} (Subject: ${draft.subject || 'Message from Qone'})`
          : draft.channel === 'whatsapp_status'
            ? `*WhatsApp Status*`
            : draft.targetPhone.includes('@g.us') || draft.targetPhone.startsWith('group-')
              ? `*${draft.targetName}* [Group]`
              : `*${draft.targetName}* (+${draft.targetPhone})`;
      return {
        reply: `Approved and sent to ${targetDesc}:\n"${draft.message}"`,
        provider: 'local',
        approvedDraft: draft,
        mutated: true,
      };
    }

    draft.status = 'failed';
    draft.error = sendRes.error;
    return {
      reply: `Draft for *${draft.targetName}* was approved, but delivery failed: ${sendRes.error}`,
      provider: 'local',
      approvedDraft: draft,
      mutated: true,
    };
  }

  // 2. Reject pending draft (fixed UTF-8 👎!)
  if (/^(reject|cancel|discard|👎|❌)(\s+([a-z0-9_-]+))?$/i.test(cleanPrompt)) {
    const idMatch = cleanPrompt.match(/^(?:reject|cancel|discard)\s+([a-z0-9_-]+)$/i);
    const targetId = idMatch?.[1];
    const draft = targetId
      ? state.approvals.find((a) => a.status === 'pending' && a.id === targetId)
      : state.approvals.find((a) => a.status === 'pending');

    if (!draft) {
      return {
        reply: 'No pending approval drafts to reject.',
        provider: 'local',
        mutated: false,
      };
    }

    draft.status = 'rejected';
    draft.resolvedAt = now;
    return {
      reply: `Discarded draft to *${draft.targetName}*. Nothing was sent.`,
      provider: 'local',
      rejectedDraft: draft,
      mutated: true,
    };
  }

  // 3a. Instant `/stop phone`, `/stop` & `/ignore` slash commands
  if (/^\/stop\s+(?:phone|autopilot)$/i.test(cleanPrompt)) {
    let cancelledPhoneJobs = 0;
    for (const job of state.phoneAutomationJobs || []) {
      if (
        job.status === 'queued' ||
        job.status === 'running' ||
        job.status === 'awaiting_payment'
      ) {
        job.status = 'cancelled';
        job.lastActionNote = 'Cancelled via /stop phone';
        job.updatedAt = now;
        cancelledPhoneJobs++;
      }
    }
    return {
      reply:
        cancelledPhoneJobs > 0
          ? `*Stopped Phone Autopilot.* Cancelled ${cancelledPhoneJobs} active phone automation job${cancelledPhoneJobs === 1 ? '' : 's'} immediately.`
          : '*Stopped Phone Autopilot.* No active phone automation jobs were queued or running.',
      provider: 'local',
      mutated: cancelledPhoneJobs > 0,
    };
  }

  if (/^\/stop$/i.test(cleanPrompt)) {
    const bStatus = getBrowserSessionStatus(userId);
    let stoppedTakeover = false;
    if (bStatus.awaitingHumanTakeover) {
      await browserCompleteHumanTakeover(userId).catch(() => {});
      stoppedTakeover = true;
    }
    let cancelledPhoneJobs = 0;
    for (const job of state.phoneAutomationJobs || []) {
      if (
        job.status === 'queued' ||
        job.status === 'running' ||
        job.status === 'awaiting_payment'
      ) {
        job.status = 'cancelled';
        job.lastActionNote = 'Cancelled via /stop';
        job.updatedAt = now;
        cancelledPhoneJobs++;
      }
    }
    let clearedPending = 0;
    for (const a of state.approvals || []) {
      if (a.status === 'pending') {
        a.status = 'rejected';
        a.resolvedAt = now;
        clearedPending++;
      }
    }
    const nothingQueued = !stoppedTakeover && cancelledPhoneJobs === 0 && clearedPending === 0;
    return {
      reply: [
        '*Stopped.*',
        stoppedTakeover ? 'Cleared pending cloud browser takeover.' : '',
        cancelledPhoneJobs > 0
          ? `Cancelled ${cancelledPhoneJobs} active phone automation job${cancelledPhoneJobs === 1 ? '' : 's'}.`
          : '',
        clearedPending > 0
          ? `Discarded ${clearedPending} pending draft${clearedPending === 1 ? '' : 's'}.`
          : '',
        nothingQueued ? 'No pending drafts, active handovers, or phone automations were queued.' : '',
        'Ready whenever you need me.',
      ]
        .filter(Boolean)
        .join(' '),
      provider: 'local',
      mutated: clearedPending > 0 || cancelledPhoneJobs > 0,
    };
  }

  const ignoreMatch = cleanPrompt.match(/^\/ignore(?:\s+(.+))?$/i);
  if (ignoreMatch) {
    const targetQuery = (ignoreMatch[1] || '').trim();
    if (!targetQuery) {
      return {
        reply: 'Tell me which chat to ignore — e.g. */ignore Marketing Group* (or type */ignore* directly inside any WhatsApp chat).',
        provider: 'local',
        mutated: false,
      };
    }
    const matched = findMatchingChat(state, targetQuery);
    if (!matched) {
      return {
        reply: `Could not find a synced chat matching *"${targetQuery}"*.`,
        provider: 'local',
        mutated: false,
      };
    }
    matched.permission = 'read_only';
    matched.taskDone = true;
    matched.triage = 'later';
    for (const m of state.matters || []) {
      if (!m.done && m.chatId === matched.id) {
        m.done = true;
        m.resolvedAt = now;
      }
    }
    return {
      reply: `*Ignored ${matched.name}.* Marked read-only, moved out of Needs You, and cleared from future nudges/briefings.`,
      provider: 'local',
      mutated: true,
    };
  }

  // 3b. Executive Intelligence Fast Slash Commands (/focus, /brief audio, /dossier, /deals, /clear drafts)
  if (/^\/focus(?:\s+(?:off|stop|end|disable))$/i.test(cleanPrompt)) {
    const res = deactivateFocusShield(state);
    return {
      reply: validateAndSanitizeReply(res.catchUpSummary),
      provider: 'local',
      mutated: res.wasActive,
    };
  }

  if (/^\/focus\s+status$/i.test(cleanPrompt)) {
    const fsState = state.focusShield;
    const isLive = Boolean(fsState?.active && Date.parse(fsState.endsAt || '') > Date.now());
    if (!isLive || !fsState) {
      return {
        reply: 'Focus Shield is currently *OFF*. Start a session anytime with */focus 1h Deep Work* or */focus 30m Driving*.',
        provider: 'local',
        mutated: false,
      };
    }
    const endLabel = formatIstTimestamp(fsState.endsAt);
    return {
      reply: [
        `*Focus Shield ACTIVE — ${fsState.label}*`,
        `• Ends at: *${endLabel} IST*`,
        `• Held messages: *${(fsState.heldMessages || []).length}* (${(fsState.heldMessages || []).filter((m) => m.isVip).length} VIP/urgent)`,
        `• Reply */focus off* anytime to end early and view your catch-up digest.`,
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  const focusOnMatch = cleanPrompt.match(/^\/focus(?:\s+([\s\S]+))?$/i);
  if (focusOnMatch) {
    const rawRest = (focusOnMatch[1] || '').trim();
    let durationMinutes = 60;
    let label = 'Deep Work';
    if (rawRest) {
      const durMatch = rawRest.match(
        /^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b(?:\s+([\s\S]+))?$/i
      );
      if (durMatch) {
        const val = Number(durMatch[1]);
        const unit = durMatch[2].toLowerCase();
        durationMinutes = unit.startsWith('h') ? Math.round(val * 60) : Math.round(val);
        label = (durMatch[3] || '').trim() || 'Deep Work';
      } else {
        label = rawRest;
      }
    }
    const focus = activateFocusShield(state, { durationMinutes, label });
    const endLabel = formatIstTimestamp(focus.endsAt);
    return {
      reply: [
        `*Focus Shield Activated — ${focus.label}*`,
        `• Active until: *${endLabel} IST* (${durationMinutes} min)`,
        `• Non-VIP DMs will receive a single polite auto-acknowledgment and be held for your catch-up digest.`,
        `• VIPs & emergency keywords ("urgent", "asap", "hospital", "payment failed") break through immediately.`,
        '',
        `_Reply */focus off* anytime to end early and review held messages._`,
      ].join('\n'),
      provider: 'local',
      mutated: true,
    };
  }

  if (/^\/(?:brief\s+audio|audio\s+brief|commute(?:\s+brief)?)$/i.test(cleanPrompt)) {
    const res = await generateCommuteAudioBriefing(state, userId, {
      sendToWhatsApp: source === 'self_chat',
    });
    const fullAudioUrl = res.record.audioUrl ? `${getPublicBaseUrl(state)}${res.record.audioUrl}` : '';
    const lines = [
      `*60-Second Commute Audio Briefing* (~${res.record.durationHintSec}s)`,
      '',
      res.record.script,
      fullAudioUrl ? `\n*Audio Link:* ${fullAudioUrl}` : '',
      res.record.deliveredToWhatsApp
        ? '_Also delivered as a WhatsApp voice briefing._'
        : res.error
          ? `_Note: ${res.error}_`
          : '',
    ].filter(Boolean);
    return {
      reply: validateAndSanitizeReply(lines.join('\n')),
      provider: 'local',
      mutated: true,
    };
  }

  const dossierMatch = cleanPrompt.match(/^\/dossier(?:\s+([\s\S]+))?$/i);
  if (dossierMatch) {
    const personQuery = (dossierMatch[1] || '').trim();
    if (!personQuery) {
      return {
        reply: 'Tell me who to brief you on — e.g. */dossier Pavana* or */dossier +919845012345*.',
        provider: 'local',
        mutated: false,
      };
    }
    const dossier = await buildPersonDossier(state, personQuery, userId);
    return {
      reply: dossier.formattedBrief,
      provider: 'local',
      mutated: false,
    };
  }

  if (/^\/(?:deals|radar\s+deals)$/i.test(cleanPrompt)) {
    const radar = buildRelationshipRadar(state);
    return {
      reply: radar.summaryText,
      provider: 'local',
      mutated: false,
    };
  }

  if (/^\/clear\s+(?:stale\s+)?drafts$/i.test(cleanPrompt)) {
    const nowMs = Date.now();
    const staleThresholdMs = 48 * 3_600_000;
    let clearedCount = 0;
    for (const draft of state.approvals || []) {
      if (draft.status !== 'pending') continue;
      const ageMs = nowMs - (Date.parse(draft.createdAt || '') || nowMs);
      if (draft.source === 'automation' || ageMs >= staleThresholdMs) {
        draft.status = 'rejected';
        draft.resolvedAt = now;
        draft.error =
          draft.source === 'automation'
            ? 'Dismissed via /clear drafts'
            : 'Auto-expired (>48h) via /clear drafts';
        clearedCount++;
      }
    }
    const remaining = (state.approvals || []).filter((a) => a.status === 'pending').length;
    return {
      reply:
        clearedCount > 0
          ? `*Cleared ${clearedCount} pending automation/stale draft${clearedCount === 1 ? '' : 's'}.* (${remaining} manual pending draft${remaining === 1 ? '' : 's'} remaining)`
          : `No pending automation or stale (>48h) drafts to clear. (${remaining} pending draft${remaining === 1 ? '' : 's'} total)`,
      provider: 'local',
      mutated: clearedCount > 0,
    };
  }

  // 3. Kill Switch ("pause everything" / "resume sending")
  if (/^(pause\s+everything|stop\s+all\s+sends?|pause\s+sends?)$/i.test(cleanPrompt)) {
    state.settings.globalSendPolicy = 'never';
    return {
      reply:
        '*All Outbound Sends Paused.* Qone will keep reading and briefing you, and will NOT send anything to anyone until you say *"resume sending"*.',
      provider: 'local',
      mutated: true,
    };
  }
  if (/^(resume\s+sending|unpause|resume\s+everything)$/i.test(cleanPrompt)) {
    state.settings.globalSendPolicy = 'ask_first';
    return {
      reply: '*Outbound Sending Resumed* (Approval-First guardrail ON).',
      provider: 'local',
      mutated: true,
    };
  }

  // 4. Help & Usage
  if (/^(help|commands|\?)$/i.test(cleanPrompt)) {
    return {
      reply: [
        `*${state.settings.brandName} — Quick Commands*`,
        `_(Ask anything in plain language — Qone searches WhatsApp, Gmail, Calendar, Drive, Sheets & the Web automatically.)_`,
        '',
        '• *morning briefing* / *radar* — Top 5 priority replies, calendar & commitments',
        '• *approve* / *👍* or *reject* / *👎* — Send or discard the latest draft',
        '• *pause everything* / *resume sending* — Outbound send kill switch',
        '• */stop* / */stop phone* — Cancel pending drafts, browser takeover & phone autopilot instantly',
        '• */ignore [Name]* — Silence a chat from Needs You & future nudges',
        '• */focus 1h Deep Work* / */focus off* — Focus Shield autopilot & catch-up digest',
        '• */brief audio* — 60-second spoken commute briefing',
        '• */dossier [Name]* / */deals* — Pre-call dossier & deal/relationship radar',
        '• */clear drafts* — Dismiss stale/automation pending drafts',
        '• *connect google* — 1-click Gmail, Calendar, Drive, Sheets & Contacts link',
        '• *sync contacts* / *sync meet* — Refresh Google Contacts or Meet transcripts',
        '• *meeting notes: [notes]* → *delegate tasks* / *build proposal for [Client]*',
        '• *block [Name]* / *unblock [Name]* / *read-only [Name]* — Chat privacy controls',
        '• *usage* — Today’s AI turn usage',
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  if (/^(?:show\s+my\s+|my\s+)?usage$/i.test(cleanPrompt)) {
    const u = state.usage || {
      dateIst: 'today',
      turnsToday: 1,
      dailyLimit: 500,
      byFeature: {},
      last7Days: [],
    };
    const pct = Math.min(100, Math.round((u.turnsToday / Math.max(1, u.dailyLimit)) * 100));
    const breakdown = Object.entries(u.byFeature || {})
      .map(([k, v]) => `• ${k}: ${v}`)
      .join('\n');
    return {
      reply: [
        `*Qone AI Usage (${u.dateIst} IST)*`,
        `• Today: *${u.turnsToday} / ${u.dailyLimit}* turns (${pct}%)`,
        breakdown ? `\n*By Feature:*\n${breakdown}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // 5. Connect / Switch / Disconnect Google, Sync Contacts, Sync Meet
  if (
    /^(?:disconnect|unlink|remove)\s+(?:my\s+)?(?:google(?:\s+(?:account|workspace|sheets|cal[ae]nd[ae]r|drive))?|gmail|sheets?|cal[ae]nd[ae]r|drive)\b/i.test(
      cleanPrompt
    )
  ) {
    const { previousEmail } = disconnectGoogleAccount(state, userId);
    const connectUrl = buildGoogleConnectUrl(state, undefined, userId);
    return {
      reply: [
        previousEmail
          ? `Disconnected *${previousEmail}* from your private Qone workspace.`
          : `Your Google connection has been cleared.`,
        '',
        `Tap your personal link below to connect your own Google account (Gmail, Calendar, Drive, Sheets & Contacts):`,
        connectUrl,
      ].join('\n'),
      provider: 'local',
      mutated: true,
    };
  }

  if (
    /^(?:connect|link|reconnect|switch|change)\s+(?:my\s+)?(?:google(?:\s+(?:account|workspace|sheets|cal[ae]nd[ae]r|drive))?|gmail|sheets?|cal[ae]nd[ae]r|drive)\b/i.test(
      cleanPrompt
    )
  ) {
    const connectUrl = buildGoogleConnectUrl(state, undefined, userId);
    const alreadyEmail = state.settings.googleOAuth?.email;
    return {
      reply: [
        alreadyEmail
          ? `*Currently Connected Google Account:* ${alreadyEmail}\nTap your personal link below to reconnect or switch to another Google account:`
          : `*Connect Your Google Account (1-Click):*\nTap your personal link below to connect Gmail, Google Sheets, Calendar, Drive & Contacts:`,
        connectUrl,
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  if (/^(?:sync|refresh|update)\s+(?:my\s+)?(?:google\s+)?contacts$/i.test(cleanPrompt)) {
    const gcRes = await listGoogleContacts(state, 2000, userId);
    if (!gcRes.ok) {
      return {
        reply: `${gcRes.error}\n\nConnect Google: ${buildGoogleConnectUrl(state, undefined, userId)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const contactMap = new Map<string, { name: string; phone: string; email?: string }>();
    for (const c of state.contacts || []) {
      const key = c.phone ? normalizeDigits(c.phone) : `email:${(c.email || '').toLowerCase()}`;
      if (key && c.name) contactMap.set(key, { name: c.name, phone: c.phone || '', ...(c.email ? { email: c.email } : {}) });
    }
    for (const gc of gcRes.contacts || []) {
      const key = gc.phone ? normalizeDigits(gc.phone) : `email:${(gc.email || '').toLowerCase()}`;
      if (!key) continue;
      const prev = contactMap.get(key);
      contactMap.set(key, {
        name: gc.name,
        phone: gc.phone || prev?.phone || '',
        ...(gc.email || prev?.email ? { email: gc.email || prev?.email } : {}),
      });
    }
    state.contacts = Array.from(contactMap.values());

    const phoneToName = new Map<string, string>();
    for (const c of state.contacts) {
      const d = normalizeDigits(c.phone);
      if (d.length >= 10) {
        phoneToName.set(d, c.name);
        phoneToName.set(`91${d.slice(-10)}`, c.name);
      }
    }
    let renamed = 0;
    for (const chat of state.chats) {
      if (chat.isGroup || !chat.phone) continue;
      const d = normalizeDigits(chat.phone);
      const realName = phoneToName.get(d) || (d.length >= 10 ? phoneToName.get(`91${d.slice(-10)}`) : undefined);
      if (realName && realName !== chat.name) {
        chat.name = realName;
        renamed++;
      }
    }
    return {
      reply: `Synced *${gcRes.contacts?.length || 0} Google Contacts* and updated *${renamed}* chat names.`,
      provider: 'local',
      mutated: true,
    };
  }

  if (
    /^(?:sync|pull|import)\s+(?:my\s+)?(?:google\s+)?meet(?:\s+(?:transcripts?|notes?|recordings?))?$/i.test(
      cleanPrompt
    )
  ) {
    const syncRes = await fetchRecentGoogleMeetTranscripts(
      state,
      state.syncedMeetDriveFileIds || [],
      userId
    );
    if (!syncRes.ok) {
      return {
        reply: `${syncRes.error}\n\nConnect Google: ${buildGoogleConnectUrl(state, undefined, userId)}`,
        provider: 'local',
        mutated: false,
      };
    }
    const items = syncRes.transcripts || [];
    if (items.length === 0) {
      return {
        reply:
          'Checked your Google Drive — no new Google Meet transcripts or Gemini meeting notes found since your last sync.',
        provider: 'local',
        mutated: false,
      };
    }
    if (!Array.isArray(state.syncedMeetDriveFileIds)) state.syncedMeetDriveFileIds = [];
    const cards: string[] = [];
    for (const tr of items) {
      const { entry } = await ingestMeetingContext(state, {
        rawText: tr.text,
        source: 'gmeet',
        titleHint: tr.name,
      });
      state.syncedMeetDriveFileIds.push(tr.id);
      cards.push(formatPostMeetingActionCard(entry));
    }
    state.lastMeetSyncAt = now;
    return {
      reply: validateAndSanitizeReply(cards.join('\n\n')),
      provider: 'openai',
      mutated: true,
    };
  }

  // 6. Privacy & Chat Hygiene
  const privMatch = cleanPrompt.match(/^(block|unblock|read[\s-]?only)\s+(?:chat\s+)?(.+)$/i);
  if (privMatch) {
    const mode = privMatch[1].toLowerCase();
    const targetName = privMatch[2].trim();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return {
        reply: `Could not find a synced chat matching *${targetName}*.`,
        provider: 'local',
        mutated: false,
      };
    }
    chat.permission = mode === 'block' ? 'blocked' : mode === 'unblock' ? 'read_write' : 'read_only';
    return {
      reply: `Privacy updated: *${chat.name}* is now set to *${chat.permission
        .replace('_', ' ')
        .toUpperCase()}*.`,
      provider: 'local',
      mutated: true,
    };
  }

  const hygieneMatch = cleanPrompt.match(
    /^(pin|unpin|mute|unmute|archive|unarchive|mark\s+read)\s+(?:chat\s+)?(.+)$/i
  );
  if (hygieneMatch) {
    const actionRaw = hygieneMatch[1].toLowerCase().replace(/\s+/, '_');
    const targetName = hygieneMatch[2].trim();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return {
        reply: `Could not find a synced chat matching *${targetName}*.`,
        provider: 'local',
        mutated: false,
      };
    }
    const targetId = chat.isGroup ? chat.id : chat.phone || chat.id;
    const res = await callWorkerEndpoint('chat-action', { userId, phone: targetId, action: actionRaw });
    return {
      reply: res.ok
        ? `Applied *${actionRaw.replace('_', ' ')}* on *${chat.name}*.`
        : `Could not apply ${actionRaw} on *${chat.name}*: ${res.error}`,
      provider: 'local',
      mutated: false,
    };
  }

  // 7. Explicit Sales AI Stack Commands: Meeting Notes, Delegate Tasks, Build Proposal
  const meetingNotesMatch = cleanPrompt.match(
    /^(?:meeting\s+notes?|call\s+notes?|gmeet\s+notes?|log\s+meeting|save\s+meeting)\s*[:\-]\s*([\s\S]+)$/i
  );
  if (meetingNotesMatch) {
    recordUsageTurn(state, 'meeting_context');
    const rawText = meetingNotesMatch[1].trim();
    const { entry } = await ingestMeetingContext(state, {
      rawText,
      source: /gmeet|google\s+meet/i.test(cleanPrompt) ? 'gmeet' : 'voice_note',
    });
    const commitLines =
      entry.commitments.length > 0
        ? entry.commitments.map((c) => `• *${c.owner}*: ${c.task} _(Due: ${c.deadline || 'TBD'})_`).join('\n')
        : '• No specific team commitments detected.';
    return {
      reply: validateAndSanitizeReply(
        [
          `*Meeting Context Saved:* *${entry.title}*`,
          entry.clientName ? `• Client: *${entry.clientName}*` : '',
          `• Summary: ${entry.summary}`,
          '',
          `*Extracted Commitments:*`,
          commitLines,
          '',
          `Next: reply *"delegate tasks"* to assign these to your team + start Missions, or *"build proposal for ${
            entry.clientName || 'client'
          }"* to generate a branded Proposal PDF.`,
        ]
          .filter(Boolean)
          .join('\n')
      ),
      provider: 'openai',
      mutated: true,
    };
  }

  if (/^(?:delegate\s+tasks?|assign\s+team\s+tasks?|assign\s+commitments?)$/i.test(cleanPrompt)) {
    const latestCtx = (state.meetingContexts || [])[0];
    if (!latestCtx) {
      return {
        reply:
          'No meeting contexts saved yet. Send *"meeting notes: <what was discussed and who owns what>"* first.',
        provider: 'local',
        mutated: false,
      };
    }
    const { drafts, missions, unmatched } = delegateCommitmentsToTeam(state, latestCtx);
    const lines = [
      `*Team Delegation Staged from "${latestCtx.title}"*`,
      `• Staged *${drafts.length}* WhatsApp task draft(s) & created *${missions.length}* active Mission(s):`,
      ...drafts.map((d) => `  - *${d.targetName}* (+${d.targetPhone}): "${d.message.slice(0, 90)}"`),
    ];
    if (unmatched.length > 0) {
      lines.push('', `*Could not match phone number for:*`, ...unmatched.map((u) => `• ${u}`));
    }
    if (drafts.length > 0) {
      lines.push('', 'Reply *send* or react 👍 to approve and dispatch the latest task draft.');
    }
    return {
      reply: lines.join('\n'),
      provider: 'local',
      createdApproval: drafts[0],
      mutated: drafts.length > 0 || missions.length > 0,
    };
  }

  const proposalMatch = cleanPrompt.match(
    /^(?:build|create|generate|make)\s+(?:a\s+)?proposal\s+(?:pdf\s+)?for\s+(.+)$/i
  );
  if (proposalMatch) {
    recordUsageTurn(state, 'proposal_pdf');
    const clientName = proposalMatch[1].trim();
    const res = await buildProposalPdfFromContext(state, { clientName });
    const deliveryPhone = normalizeDigits(params.senderPhone || state.settings.ownerPhone || '');
    if (deliveryPhone) {
      await uploadAndSendMetaCloudMedia({
        toPhone: deliveryPhone,
        buffer: res.pdfBuffer,
        mimeType: 'application/pdf',
        fileName: res.fileName,
        mediaType: 'document',
        caption: `Proposal PDF for ${clientName}`,
      }).catch(() => {});
    }

    let createdApproval: ApprovalDraft | undefined;
    let emailApproval: ApprovalDraft | undefined;
    if (res.clientPhone) {
      const draft: ApprovalDraft = {
        id: `prop-wa-${Date.now()}`,
        channel: 'whatsapp',
        targetPhone: normalizeWhatsAppPhone(res.clientPhone),
        targetName: clientName,
        message: res.summaryText,
        attachmentPath: res.filePath,
        attachmentName: res.fileName,
        reason: `Proposal PDF (WhatsApp) for ${clientName}`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(draft);
      createdApproval = draft;
    }
    if (res.clientEmail && state.settings.googleOAuth?.accessToken) {
      const mailDraft: ApprovalDraft = {
        id: `prop-mail-${Date.now() + 1}`,
        channel: 'email',
        targetPhone: '',
        targetEmail: res.clientEmail,
        subject: `Proposal for ${clientName} — ${state.settings.brandName}`,
        targetName: `${clientName} (${res.clientEmail})`,
        message: res.summaryText,
        attachmentPath: res.filePath,
        attachmentName: res.fileName,
        reason: `Proposal PDF (Gmail Attachment) for ${clientName}`,
        source,
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(mailDraft);
      emailApproval = mailDraft;
      if (!createdApproval) createdApproval = mailDraft;
    }

    const deliveryLines = [
      `*Proposal PDF Generated & Sent:* \`${res.fileName}\``,
      createdApproval && createdApproval.channel === 'whatsapp'
        ? `• *WhatsApp PDF Draft Ready:* ${clientName} (+${createdApproval.targetPhone})`
        : '',
      emailApproval
        ? `• *Gmail PDF Attachment Draft Ready:* ${res.clientEmail} (Subject: ${emailApproval.subject})`
        : '',
      '',
      createdApproval
        ? `Message:\n> ${res.summaryText}\n\n_Reply *send* or react 👍 to deliver._`
        : `(Share ${clientName}'s WhatsApp number or email if you'd like me to stage delivery.)`,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      reply: deliveryLines,
      provider: 'openai',
      createdApproval,
      mutated: Boolean(createdApproval || emailApproval),
    };
  }

  // 8. Team Directory, n8n Workflow Registry & Settings Toggles
  const addTeamMatch = cleanPrompt.match(
    /^(?:add\s+team(?:\s+member)?|register\s+team(?:\s+member)?)\s*[:\-]\s*([^,\-|]+)[,\-|]\s*([^,\-|]+)(?:[,\-|]\s*(.+))?$/i
  );
  if (addTeamMatch) {
    const name = addTeamMatch[1].trim();
    const role = addTeamMatch[2].trim();
    const rawThird = (addTeamMatch[3] || '').trim();
    const matchedChat = findMatchingChat(state, name);
    const savedContact = (state.contacts || []).find((c) =>
      c.name.toLowerCase().includes(name.toLowerCase())
    );
    const phone = normalizeWhatsAppPhone(rawThird || matchedChat?.phone || savedContact?.phone || '');
    if (!Array.isArray(state.teamDirectory)) state.teamDirectory = [];
    state.teamDirectory = state.teamDirectory.filter(
      (t) => t.name.toLowerCase() !== name.toLowerCase()
    );
    state.teamDirectory.unshift({
      id: `team-${Date.now()}`,
      name,
      role,
      phone,
      skills: role
        .split(/[/,&]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    });
    return {
      reply: `*Team Member Saved:* *${name}* — ${role}${
        phone ? ` (+${phone})` : ' (add phone number in /today → Work → Team)'
      }`,
      provider: 'local',
      mutated: true,
    };
  }

  const addWfMatch = cleanPrompt.match(
    /^(?:add\s+(?:n8n\s+)?workflow|connect\s+(?:n8n\s+)?workflow)\s*[:\-]\s*(.+?)\s*[\-|]\s*(https?:\/\/\S+)(?:\s*[\-|]\s*(.+))?$/i
  );
  if (addWfMatch) {
    const wfName = addWfMatch[1].trim();
    const webhookUrl = addWfMatch[2].trim();
    const desc = (addWfMatch[3] || `n8n workflow: ${wfName}`).trim();
    if (!Array.isArray(state.n8nWorkflows)) state.n8nWorkflows = [];
    state.n8nWorkflows = state.n8nWorkflows.filter(
      (w) => w.name.toLowerCase() !== wfName.toLowerCase()
    );
    state.n8nWorkflows.unshift({
      id: `wf-${Date.now()}`,
      name: wfName,
      description: desc,
      webhookUrl,
      active: true,
      createdAt: now,
    });
    return {
      reply: `*n8n Workflow Connected:* *${wfName}*\n• Webhook: ${webhookUrl}\n• Run it anytime by saying *"run workflow ${wfName}"*.`,
      provider: 'local',
      mutated: true,
    };
  }

  if (/^(?:list|show|my)\s+(?:n8n\s+)?workflows$/i.test(cleanPrompt)) {
    const wfs = state.n8nWorkflows || [];
    if (wfs.length === 0) {
      return {
        reply:
          'No external n8n workflows registered yet. Connect one with:\n`add workflow: Lead Scraper - https://your-n8n/webhook/...`',
        provider: 'local',
        mutated: false,
      };
    }
    return {
      reply: [
        `*Connected n8n Workflows (${wfs.length}):*`,
        ...wfs.map((w) => `• *${w.name}* [${w.active ? 'ON' : 'OFF'}] — ${w.description}`),
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  if (/^(turn\s+on|enable|turn\s+off|disable)\s+voice\s+(?:reply\s+)?mode$/i.test(cleanPrompt)) {
    const on = /^(turn\s+on|enable)/i.test(cleanPrompt);
    state.settings.voiceReplyMode = on;
    return {
      reply: on
        ? '*Voice-First Driving Mode ON:* When you send a voice note, Qone will reply with a spoken voice note too.'
        : '*Voice-First Driving Mode OFF:* Qone will reply in text.',
      provider: 'local',
      mutated: true,
    };
  }

  if (/^(turn\s+on|enable|turn\s+off|disable)\s+proactive\s+(?:auto[\s-]?)?drafts?$/i.test(cleanPrompt)) {
    const on = /^(turn\s+on|enable)/i.test(cleanPrompt);
    state.settings.proactiveDraftSuggestions = on;
    return {
      reply: on
        ? '*Proactive Auto-Draft Suggestions ON.*'
        : '*Proactive Auto-Draft Suggestions OFF:* Qone will only draft replies when you ask.',
      provider: 'local',
      mutated: true,
    };
  }

  const digestToggleMatch = cleanPrompt.match(
    /^(turn\s+on|turn\s+off|enable|disable|pause|resume)\s+(?:the\s+)?(.+?(?:digest|briefing|check[\s-]?in|wrap[\s-]?up|review|radar).*)$/i
  );
  if (digestToggleMatch) {
    const enable = /^(turn\s+on|enable|resume)$/i.test(digestToggleMatch[1].trim());
    const target = digestToggleMatch[2].trim().toLowerCase();
    const matchedAuto = (state.automations || []).find(
      (a) =>
        a.name.toLowerCase().includes(target) ||
        target.split(/\s+/).some((w) => w.length >= 4 && a.name.toLowerCase().includes(w))
    );
    if (matchedAuto) {
      matchedAuto.active = enable;
      return {
        reply: `*${matchedAuto.name}* (${matchedAuto.scheduleTimeIst} IST) is now *${
          enable ? 'ON' : 'PAUSED'
        }*.`,
        provider: 'local',
        mutated: true,
      };
    }
  }

  const autoModeMatch = cleanPrompt.match(
    /^(?:send\s+to\s+(.+?)\s+without\s+drafts?|enable\s+autonomous\s+(?:mode\s+)?for\s+(.+)|require\s+approval\s+for\s+(.+)|disable\s+autonomous\s+(?:mode\s+)?for\s+(.+))$/i
  );
  if (autoModeMatch) {
    const enableAuto = Boolean(autoModeMatch[1] || autoModeMatch[2]);
    const targetName = (
      autoModeMatch[1] ||
      autoModeMatch[2] ||
      autoModeMatch[3] ||
      autoModeMatch[4] ||
      ''
    ).trim();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return {
        reply: `Could not find a synced chat matching *${targetName}*.`,
        provider: 'local',
        mutated: false,
      };
    }
    chat.sendsWithoutAsking = enableAuto;
    return {
      reply: enableAuto
        ? `*Autonomous Mode ON* for *${chat.name}*: future messages you ask me to send to them will deliver immediately without draft approval.`
        : `*Approval-First ON* for *${chat.name}*: I will always show a draft for your 👍 before sending.`,
      provider: 'local',
      mutated: true,
    };
  }

  const snoozeMatch = cleanPrompt.match(
    /^snooze\s+(.+?)(?:\s+(?:until|for)\s+(later\s+today|tomorrow(?:\s+morning)?|next\s+week|\d+\s*(?:h|hr|hrs|hours?)))?$/i
  );
  if (snoozeMatch) {
    const targetName = snoozeMatch[1].trim();
    const when = (snoozeMatch[2] || 'tomorrow morning').toLowerCase();
    const chat = findMatchingChat(state, targetName);
    if (!chat) {
      return {
        reply: `Could not find a synced chat matching *${targetName}*.`,
        provider: 'local',
        mutated: false,
      };
    }
    const baseMs = Date.now();
    const addMs = when.includes('next week')
      ? 7 * 86400_000
      : when.includes('tomorrow')
        ? 18 * 3600_000
        : when.includes('later')
          ? 4 * 3600_000
          : (parseInt(when, 10) || 4) * 3600_000;
    chat.snoozedUntil = new Date(baseMs + addMs).toISOString();
    chat.triage = 'later';
    return {
      reply: `Snoozed *${chat.name}* until *${formatIstTimestamp(chat.snoozedUntil)} IST*.`,
      provider: 'local',
      mutated: true,
    };
  }

  if (/^(stop\s+reminders?|cancel\s+reminders?)$/i.test(cleanPrompt)) {
    let cancelled = 0;
    for (const r of state.reminders || []) {
      if (r.status === 'scheduled' && r.repeatMinutes) {
        r.status = 'cancelled';
        cancelled++;
      }
    }
    return {
      reply:
        cancelled > 0
          ? `Stopped ${cancelled} repeating reminder(s).`
          : 'No active repeating reminders right now.',
      provider: 'local',
      mutated: cancelled > 0,
    };
  }

  if (/^(mark\s+mission\s+done|mission\s+done|complete\s+mission)$/i.test(cleanPrompt)) {
    const m = (state.missions || []).find(
      (x) => x.status === 'active' || x.status === 'waiting_reply' || x.status === 'escalated'
    );
    if (!m) return { reply: 'No active missions right now.', provider: 'local', mutated: false };
    m.status = 'completed';
    m.log.push({ time: now, note: 'Marked completed by owner.' });
    return { reply: `Mission completed: *${m.title}*`, provider: 'local', mutated: true };
  }

  const quickCloseMatch = cleanPrompt.match(/^(?:(\d+)\s+done|drop\s+(\d+)|done\s+(\d+))$/i);
  if (quickCloseMatch) {
    const num = Number(quickCloseMatch[1] || quickCloseMatch[2] || quickCloseMatch[3]);
    const matters = (state.matters || []).filter((m) => !m.done);
    const targetMatter = matters[num - 1];
    if (targetMatter) {
      targetMatter.done = true;
      targetMatter.bucket = 'later';
      return {
        reply: `Closed item #${num}: *${targetMatter.title}* (${targetMatter.chatName}).`,
        provider: 'local',
        mutated: true,
      };
    }
  }

  const chatNoteMatch = cleanPrompt.match(/^remember\s+for\s+(.+?)\s*[:\-]\s*(.+)$/i);
  if (chatNoteMatch) {
    const targetChat = chatNoteMatch[1].trim();
    const noteText = redactSecrets(chatNoteMatch[2].trim());
    const matched = findMatchingChat(state, targetChat);
    const key = matched?.name || targetChat;
    if (!state.chatNotes) state.chatNotes = {};
    state.chatNotes[key] = noteText;
    return {
      reply: `Saved private convention for *${key}*:\n"${noteText}"`,
      provider: 'local',
      mutated: true,
    };
  }

  const teachSkillMatch = cleanPrompt.match(/^(?:teach\s+skill|new\s+skill|save\s+skill)\s*[:\-]\s*(.+)$/i);
  if (teachSkillMatch) {
    const raw = teachSkillMatch[1].trim();
    const parts = raw.split(/\s+[—\-]\s+|:\s+/);
    const skillName = parts.length > 1 ? parts[0].trim() : raw.slice(0, 40);
    const instructions = parts.length > 1 ? parts.slice(1).join(' — ').trim() : raw;
    const existing = state.assistantSkills.find(
      (s) => s.name.toLowerCase() === skillName.toLowerCase()
    );
    if (existing) {
      existing.instructions = instructions;
      existing.enabled = true;
      existing.updatedAt = now;
    } else {
      state.assistantSkills.unshift({
        id: `skill-${Date.now()}`,
        name: skillName,
        type: 'custom',
        description: instructions.slice(0, 120),
        instructions,
        enabled: true,
        updatedAt: now,
      });
    }
    return {
      reply: `*Skill Learned & Activated:* *${skillName}*\n• Procedure: ${instructions}`,
      provider: 'local',
      mutated: true,
    };
  }

  const forgetSkillMatch = cleanPrompt.match(/^forget\s+skill\s+(.+)$/i);
  if (forgetSkillMatch) {
    const target = forgetSkillMatch[1].trim().toLowerCase();
    const before = state.assistantSkills.length;
    state.assistantSkills = state.assistantSkills.filter(
      (s) => !s.name.toLowerCase().includes(target)
    );
    return {
      reply:
        state.assistantSkills.length < before
          ? `Forgot custom skill matching *${forgetSkillMatch[1].trim()}*.`
          : `No skill found matching *${forgetSkillMatch[1].trim()}*.`,
      provider: 'local',
      mutated: state.assistantSkills.length < before,
    };
  }

  if (/^(?:list|show|my)\s+(?:watch\s+)?rules$/i.test(cleanPrompt)) {
    const rules = state.watchRules || [];
    if (rules.length === 0) {
      return {
        reply: 'No Watch-and-Act rules configured yet.',
        provider: 'local',
        mutated: false,
      };
    }
    return {
      reply: [
        `*Active Watch-and-Act Rules (${rules.length}):*`,
        ...rules.map(
          (r) =>
            `• *${r.name}* [${r.active ? 'ON' : 'OFF'}] — ${r.triggerType} "${r.matchValue}" → ${r.actionType} (${r.triggerCount} hits)`
        ),
      ].join('\n'),
      provider: 'local',
      mutated: false,
    };
  }

  // Explicit mission: ... and save to wiki: ... colon commands
  const missionMatch = cleanPrompt.match(/^(?:new\s+|create\s+)?mission\s*[:\-]\s*(.+)$/i);
  if (missionMatch) {
    const body = missionMatch[1].trim();
    const byMatch = body.match(/\bby\s+([^,.]+)$/i);
    const deadlineIst = byMatch ? byMatch[1].trim() : 'In 48 hours IST';
    const withMatch = body.match(/\b(?:with|to|for)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/);
    const targetName = withMatch ? withMatch[1].trim() : 'Unassigned';
    const matchedChat = targetName !== 'Unassigned' ? findMatchingChat(state, targetName) : undefined;

    const mission: ClawMission = {
      id: `mission-${Date.now()}`,
      title: body.length > 56 ? `${body.slice(0, 56)}...` : body,
      goal: body,
      targetName: matchedChat?.name || targetName,
      targetPhone: matchedChat?.phone || '',
      deadlineIst,
      status: 'active',
      requireApproval: state.settings.approvalFirstMode,
      checkInIntervalHours: 24,
      log: [{ time: now, note: `Mission created via ${source}.` }],
      createdAt: now,
    };
    state.missions.unshift(mission);
    return {
      reply: [
        `*Mission Activated:* ${mission.title}`,
        `• Target: *${mission.targetName}*${mission.targetPhone ? ` (+${mission.targetPhone})` : ''}`,
        `• Deadline: ${mission.deadlineIst}`,
      ].join('\n'),
      provider: 'local',
      createdMission: mission,
      mutated: true,
    };
  }

  const wikiMatch = cleanPrompt.match(
    /^(?:save\s+to\s+wiki|wiki\s+save|add\s+to\s+wiki)\s*[:\-]\s*(.+)$/i
  );
  if (wikiMatch) {
    const raw = redactSecrets(wikiMatch[1].trim());
    const urlMatch = raw.match(/https?:\/\/\S+/i);
    const parts = raw.split(/\s+[—\-]\s+|:\s+/);
    const title = parts.length > 1 ? parts[0].trim().slice(0, 80) : raw.slice(0, 60);
    const content = parts.length > 1 ? parts.slice(1).join(' — ').trim() : raw;
    const entry: WikiEntry = {
      id: `wiki-${Date.now()}`,
      title,
      category: urlMatch ? 'Link' : 'Note',
      content,
      url: urlMatch ? urlMatch[0] : undefined,
      tags: title
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, '')
        .split(/\s+/)
        .filter((t) => t.length >= 3)
        .slice(0, 5),
      createdAt: now,
    };
    state.wiki.unshift(entry);
    return {
      reply: `*Saved to Personal Wiki:*\n• *${entry.title}* [${entry.category}]\n• ${entry.content}`,
      provider: 'local',
      createdWiki: entry,
      mutated: true,
    };
  }

  // Deterministic morning briefing / radar ONLY when OpenAI is NOT configured
  if (!hasOpenAiKey) {
    if (
      /\b(morning\s+briefing|daily\s+brief|brief\s+me|start\s+my\s+day|executive\s+briefing)\b/i.test(
        lower
      ) ||
      lower === 'briefing'
    ) {
      return {
        reply: buildMorningBriefing(state),
        provider: 'local',
        mutated: false,
      };
    }
    if (
      /\b(commitment\s*radar|triage|commitments|needs\s+you|pending\s+replies|who\s+is\s+waiting)\b/i.test(
        lower
      ) ||
      lower === 'radar'
    ) {
      return {
        reply: buildCommitmentRadar(state),
        provider: 'local',
        mutated: false,
      };
    }
  }

  // -------------------------------------------------------------------------
  // LAYER 2: Perisclaw-Grade Multi-Step Agentic Tool-Calling Loop
  // -------------------------------------------------------------------------
  if (hasOpenAiKey && (state.settings.aiProvider === 'auto' || state.settings.aiProvider === 'openai')) {
    const loopRes = await runAgenticLoop(
      {
        state,
        userId,
        source,
        senderPhone: params.senderPhone,
        senderName: params.senderName,
      },
      cleanPrompt
    );
    if (loopRes) {
      return {
        reply: loopRes.text,
        provider: 'openai',
        createdApproval: loopRes.createdApproval,
        createdMission: loopRes.createdMission,
        createdWiki: loopRes.createdWiki,
        toolSummary: loopRes.toolSummary,
        mutated: loopRes.mutated,
      };
    }
  }

  // Optional opt-in n8n router ONLY when explicitly enabled via env flag
  if (process.env.N8N_ROUTER_ENABLED === 'true') {
    const n8nReply = await callOptionalN8nRouter(cleanPrompt, state);
    if (n8nReply) {
      return {
        reply: n8nReply,
        provider: 'openai',
        mutated: false,
      };
    }
  }

  // Fallback to Gemini / Sarvam (with secret redaction & reply validation)
  const fallbackLlm = await callFallbackLlm(state, cleanPrompt);
  if (fallbackLlm) {
    return {
      reply: fallbackLlm.text,
      provider: fallbackLlm.provider,
      mutated: false,
    };
  }

  // Deterministic Local Fallback for multi-month history / briefing / radar even when OpenAI credits are exhausted!
  const openAiFail = getLastOpenAiFailureReason();
  const isQuotaOut = Boolean(
    openAiFail &&
      (/credit_balance_exhausted|insufficient_quota|no\s+credits\s+remaining|billing/i.test(
        `${openAiFail.code || ''} ${openAiFail.message || ''}`
      ))
  );

  if (
    /\b(past\s+\d+\s+(?:month|months|week|weeks|day|days)|last\s+\d+\s+(?:month|months|week|weeks|day|days)|history|october|november|december|conversations?\s+with|summarize\s+my\s+whatsapp)\b/i.test(
      cleanPrompt
    )
  ) {
    const daysMatch = cleanPrompt.match(/(\d+)\s*(month|months|week|weeks|day|days)/i);
    let daysBack = 60;
    if (daysMatch) {
      const n = Number(daysMatch[1]) || 2;
      const unit = daysMatch[2].toLowerCase();
      daysBack = unit.startsWith('month') ? n * 31 : unit.startsWith('week') ? n * 7 : n;
    }
    const promptLower = cleanPrompt.toLowerCase();
    const matchedChat = [...(state.chats || [])]
      .filter((c) => {
        if (c.archived || !c.name) return false;
        const n = c.name.trim().toLowerCase();
        if (n.length < 4) return false;
        const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(promptLower);
      })
      .sort((a, b) => (b.name?.length || 0) - (a.name?.length || 0))[0];
    let digest = buildWhatsAppHistoryDigest(state, {
      daysBack: Math.min(365, Math.max(7, daysBack)),
      chatNameOrPhone: matchedChat?.name,
      maxChats: matchedChat ? 1 : 8,
    });
    if (digest.chats.length === 0 && matchedChat) {
      digest = buildWhatsAppHistoryDigest(state, {
        daysBack: Math.min(365, Math.max(7, daysBack)),
        maxChats: 8,
      });
    }
    if (digest.chats.length > 0) {
      const lines: string[] = [
        `*WhatsApp History Digest* (${digest.dateRangeIst})`,
        `Synced across *${digest.totalChatsInRange}* chat${digest.totalChatsInRange === 1 ? '' : 's'} (*${digest.totalMessagesInRange}* messages; oldest synced: ${digest.oldestSyncedOverallIst || 'N/A'}).`,
        '',
      ];
      for (const ch of digest.chats.slice(0, matchedChat ? 1 : 5)) {
        const monthlyStr = ch.monthlyCounts.map((mc) => `${mc.month}: ${mc.count}`).join(' · ');
        lines.push(`*${ch.chatName}*${ch.isGroup ? ' [Group]' : ''} — ${ch.messagesInRange} msgs (${monthlyStr})`);
        for (const ex of ch.keyExcerpts.slice(0, matchedChat ? 9 : 3)) {
          const senderTag = ch.isGroup ? `${ex.senderName}: ` : ex.direction === 'outbound' ? 'You: ' : `${ch.chatName}: `;
          lines.push(`• _${ex.timestampIst}_ — ${senderTag}${ex.body.slice(0, 140)}`);
        }
        lines.push('');
      }
      if (isQuotaOut) {
        lines.push(
          `_Note: OpenAI API credits are currently exhausted — top up at https://platform.openai.com/settings/organization/billing/ for full AI synthesis._`
        );
      }
      return {
        reply: validateAndSanitizeReply(lines.join('\n')),
        provider: 'local',
        mutated: false,
      };
    }
  }

  // Clean configuration / quota prompt — NEVER dump raw WhatsApp chats!
  return {
    reply: [
      isQuotaOut ? `*OpenAI API Credits Exhausted*` : `*AI Engine Not Configured*`,
      '',
      isQuotaOut
        ? `Your OpenAI API key has \$0 credits remaining. Add credits at https://platform.openai.com/settings/organization/billing/ (or paste a fresh OpenAI / Gemini API key in Qone Settings → Personalization).`
        : hasOpenAiKey
          ? `I hit a temporary issue reaching OpenAI right now (${openAiFail?.code || openAiFail?.status || 'network'}). Please try again in a moment.`
          : `Please configure \`OPENAI_API_KEY\` (in Settings → Personalization or your server \`.env\`) to enable Qone's full WhatsApp, Gmail, Calendar, Drive, and Cloud Browser agent.`,
      '',
      `Offline commands that still work right now: *morning briefing*, *radar*, *approve*, *reject*, *help*.`,
    ].join('\n'),
    provider: 'local',
    mutated: false,
  };
}
