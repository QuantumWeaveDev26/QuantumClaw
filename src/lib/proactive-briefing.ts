import { ApprovalDraft, ClawChat, ClawWorkspace } from './types';
import { rankTopNeedsYou, validateAndSanitizeReply } from './wa-search';
import { isBusinessLeadAlertChat, isPromotionalChat } from './promo-filter';
import { redactSecrets } from './secret-guard';
import { buildLeadsReport } from './agent-tools';
import { buildGoogleConnectUrl, listCalendarEvents } from './google-workspace';
import { buildOwnerWritingVoice } from './writing-voice';
import { formatPerisclawDraftCard } from './meta-cloud-wa';
import {
  getActiveExposedSecretWarnings,
  syncCrossDayCommitments,
} from './commitment-tracker';

export type BriefingKind = 'morning' | 'evening' | 'weekly';

function getIstDateStr(d = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatIstShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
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

function formatThreadExcerpt(chat: ClawChat, ownerName: string, limit = 5): string {
  const msgs = (chat.messages || []).slice(-limit);
  if (msgs.length === 0) return chat.lastMessage ? `  - ${redactSecrets(chat.lastMessage).slice(0, 220)}` : '';
  return msgs
    .map((m) => {
      const who = m.direction === 'outbound' ? ownerName || 'You' : m.senderName || chat.name;
      return `  - [${formatIstShort(m.timestamp)}] ${who}: ${redactSecrets(m.body || '').replace(/\s+/g, ' ').slice(0, 220)}`;
    })
    .join('\n');
}

function getRealHumanChats(state: ClawWorkspace): ClawChat[] {
  const ownerPhone = (state.settings.ownerPhone || '').replace(/\D/g, '');
  return (state.chats || []).filter(
    (c) =>
      c &&
      c.permission !== 'blocked' &&
      !c.archived &&
      !isPromotionalChat(c, ownerPhone) &&
      !isBusinessLeadAlertChat(c.name, c.phone, c.lastMessage)
  );
}

/**
 * Generates a crisp, executive Perisclaw-style Morning Brief, Evening Wrap-Up, or Weekly Review
 * grounded 100% in real human threads, actual messages, Google Calendar, leads, missions & drafts.
 * Strictly ignores archived chats and promotional blasts (JioMart, Bajaj Finance, Star Health, etc.).
 */
export async function generatePerisclawBriefing(params: {
  state: ClawWorkspace;
  userId: string;
  kind: BriefingKind;
}): Promise<{ text: string; itemCount: number }> {
  const { state, userId, kind } = params;
  const now = new Date();
  const todayIst = getIstDateStr(now);
  const firstName = (state.settings.ownerName || 'there').trim().split(/\s+/)[0] || 'there';
  const ownerName = state.settings.ownerName || 'You';
  const humanChats = getRealHumanChats(state);

  // 0. Refresh persistent cross-day commitments (auto-closes resolved loops!) & scan exposed secrets
  await syncCrossDayCommitments(state).catch(() => {});
  const openCommitments = (state.matters || []).filter((m) => !m.done).slice(0, 8);
  const resolvedTodayCommitments = (state.matters || [])
    .filter((m) => m.done && m.resolvedAt && getIstDateStr(new Date(m.resolvedAt)) === todayIst)
    .slice(0, 6);
  const exposedSecrets = getActiveExposedSecretWarnings(state);

  // 1. Top 8 priority human chats needing reply (with real recent messages!)
  const ranked = rankTopNeedsYou(state, 8);
  const topChats = ranked.items
    .map((it) => humanChats.find((c) => c.id === it.chatId))
    .filter((c): c is ClawChat => Boolean(c));

  // Save numbered items so user can reply "1 done", "drop 2", or "draft 1"
  state.lastBriefItems = topChats.slice(0, 6).map((c, idx) => ({
    index: idx + 1,
    chatId: c.id,
    chatName: c.name,
    title: redactSecrets(c.lastMessage || '').slice(0, 90),
  }));

  // 2. Waiting on others (open outbound promises/questions)
  const waitingChats = humanChats
    .filter((c) => c.triage === 'waiting' && !c.taskDone)
    .sort((a, b) => Date.parse(b.lastTimestamp || '0') - Date.parse(a.lastTimestamp || '0'))
    .slice(0, 5);

  // 3. Sorted / handled today (real outbound human replies sent today IST)
  const sortedToday = humanChats
    .filter((c) => {
      if (c.lastDirection !== 'outbound') return false;
      const d = c.lastTimestamp ? getIstDateStr(new Date(c.lastTimestamp)) : '';
      return d === todayIst;
    })
    .slice(0, 6);

  // 4. Deterministic leads count today / this week
  const leadsSummary = buildLeadsReport(state, kind === 'weekly' ? 'week' : 'today');

  // 5. Today's Google Calendar events (if connected)
  let calendarBlock = 'Google Calendar not connected.';
  const googleConnected = Boolean(state.settings.googleOAuth?.accessToken);
  if (googleConnected) {
    const cal = await listCalendarEvents(
      state,
      kind === 'weekly' ? 7 : 1,
      { maxResults: 10 },
      userId
    ).catch(
      () => ({ ok: false, events: [] as Array<{ summary: string; start: string; meetLink?: string }> })
    );
    if (cal.ok && cal.events && cal.events.length > 0) {
      calendarBlock = cal.events
        .map((e) => `- ${formatIstShort(e.start)}: ${e.summary}${e.meetLink ? ` (${e.meetLink})` : ''}`)
        .join('\n');
    } else if (cal.ok) {
      calendarBlock = 'No meetings scheduled on Calendar.';
    }
  }

  // 6. Active Missions, Pending Approvals & Due Reminders
  const activeMissions = (state.missions || [])
    .filter((m) => m.status === 'active' || m.status === 'waiting_reply' || m.status === 'escalated')
    .slice(0, 5);
  const pendingDrafts = (state.approvals || []).filter((a) => a.status === 'pending').slice(0, 4);
  const upcomingReminders = (state.reminders || [])
    .filter((r) => r.status === 'scheduled')
    .slice(0, 5);

  const connectUrl = buildGoogleConnectUrl(state, undefined, userId);

  const contextLines = [
    `BRIEFING_KIND: ${kind.toUpperCase()}`,
    `CURRENT_IST: ${now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })} IST`,
    `OWNER: ${state.settings.ownerName} (+${state.settings.ownerPhone || ''})`,
    `USER_FACTS:\n${(state.userFacts || []).map((f) => `- ${f.key}: ${f.value}`).join('\n') || '(none)'}`,
    '',
    `TOP_HUMAN_CHATS_WAITING_ON_OWNER (${topChats.length} of ${ranked.totalNeedsYou} total — ZERO promo/archived):`,
    topChats.length > 0
      ? topChats
          .map(
            (c, i) =>
              `${i + 1}. ${c.name}${c.phone ? ` (+${c.phone})` : ''} ${c.isGroup ? '[Group]' : '[DM]'} (last: ${formatIstShort(c.lastTimestamp)}):\n${formatThreadExcerpt(c, ownerName, 5)}`
          )
          .join('\n\n')
      : '(All clear — no human chats waiting on you right now.)',
    '',
    `WAITING_ON_OTHERS (${waitingChats.length}):`,
    waitingChats.length > 0
      ? waitingChats
          .map((c) => `- ${c.name}: "${redactSecrets(c.lastMessage || '').slice(0, 140)}" (${formatIstShort(c.lastTimestamp)})`)
          .join('\n')
      : '(none)',
    '',
    `SORTED_TODAY (${sortedToday.length}):`,
    sortedToday.length > 0
      ? sortedToday
          .map((c) => `- ${c.name}: you replied "${redactSecrets(c.lastMessage || '').slice(0, 120)}"`)
          .join('\n')
      : '(none yet today)',
    '',
    `LEADS_REPORT:\n${
      leadsSummary.uniqueLeadsCount > 0
        ? `${leadsSummary.uniqueLeadsCount} unique lead(s) (${leadsSummary.totalPings} pings) for ${leadsSummary.periodLabel}: ${leadsSummary.leads.slice(0, 6).map((l) => `${l.name} (+${l.phone})`).join(', ')}`
        : `0 leads for ${leadsSummary.periodLabel}`
    }`,
    '',
    `GOOGLE_CALENDAR:\n${calendarBlock}`,
    !googleConnected ? `GOOGLE_CONNECT_LINK_IF_MENTIONED: ${connectUrl}` : '',
    '',
    `OPEN_CROSS_DAY_COMMITMENTS (${openCommitments.length} tracked across days — PRIORITIZE deadlines!):`,
    openCommitments.length > 0
      ? openCommitments
          .map(
            (m, i) =>
              `${i + 1}. [${m.bucket}${m.dueLabel ? ` | ${m.dueLabel}` : ''}] ${m.title} (${m.chatName}) — ${m.summary}`
          )
          .join('\n')
      : '(none)',
    '',
    `RESOLVED_COMMITMENTS_TODAY (${resolvedTodayCommitments.length}):`,
    resolvedTodayCommitments.length > 0
      ? resolvedTodayCommitments.map((m) => `- ${m.title} (${m.chatName})`).join('\n')
      : '(none)',
    '',
    `EXPOSED_SECRET_SECURITY_WARNINGS (${exposedSecrets.length} — if > 0, flag #1 urgently and offer to ask them to delete it!):`,
    exposedSecrets.length > 0
      ? exposedSecrets
          .map((s) => `- ${s.secretType} (${s.snippet.slice(0, 70)}) exposed in "${s.chatName}"`)
          .join('\n')
      : '(none — all clear)',
    '',
    `ACTIVE_MISSIONS:\n${activeMissions.length > 0 ? activeMissions.map((m) => `- ${m.title} (${m.targetName}, deadline: ${m.deadlineIst}, status: ${m.status})`).join('\n') : '(none)'}`,
    '',
    `PENDING_APPROVAL_DRAFTS:\n${pendingDrafts.length > 0 ? pendingDrafts.map((d) => `- Draft for ${d.targetName}: "${redactSecrets(d.message).slice(0, 100)}"`).join('\n') : '(none)'}`,
    '',
    `SCHEDULED_REMINDERS:\n${upcomingReminders.length > 0 ? upcomingReminders.map((r) => `- ${r.dueLabelIst}: ${r.message}`).join('\n') : '(none)'}`,
  ]
    .filter((l) => l !== undefined)
    .join('\n');

  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  const model = (process.env.OPENAI_AGENT_MODEL || state.settings.agentModel || 'gpt-4o').trim();

  if (apiKey) {
    try {
      const styleInstruction =
        kind === 'morning'
          ? [
              `Write a crisp, human Perisclaw-style *Morning Executive Briefing* for ${firstName}.`,
              `- Start with: "Morning, ${firstName}." followed by a 1-sentence executive headline of today's biggest priorities.`,
              `- List the top 3–5 genuinely important human action items numbered 1–5, referencing the EXACT topic, deadline, and contact name (+phone for DMs) from the actual messages.`,
              `- Offer a concrete micro-action on key items (e.g., "Want me to draft a quick reply?" or "Want a 3 PM reminder?").`,
              `- Include today's Calendar meetings (if any) and today's lead count (if > 0) concisely.`,
              `- If Google Calendar isn't connected, mention it briefly in 1 line with the bare connect URL.`,
              `- End with a single short line: "_Reply e.g. 'draft 1', '1 done', or 'remind me at 3 PM'._"`,
            ].join('\n')
          : kind === 'evening'
            ? [
                `Write a crisp, human Perisclaw-style *Evening Wrap-Up* for ${firstName}.`,
                `- Start with: "Evening, ${firstName}." and briefly acknowledge what got sorted today (from SORTED_TODAY) if any.`,
                `- List only the top 2–4 real human items still open before tomorrow, numbered 1–4, with exact context & who's waiting.`,
                `- End with a short offer to draft a follow-up or roll open items to tomorrow morning.`,
              ].join('\n')
            : [
                `Write a crisp Perisclaw-style *Weekly Review* for ${firstName}.`,
                `- Start with: "*Your week in review*"`,
                `- Summarize what moved forward, lead volume, active missions, and top 3 priorities heading into Monday.`,
              ].join('\n');

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: 750,
          messages: [
            {
              role: 'system',
              content: [
                `You are ${state.settings.brandName || 'Qone'}, a Perisclaw-grade WhatsApp Executive Assistant.`,
                styleInstruction,
                `STRICT RULES:`,
                `- NEVER invent facts, numbers, dates, or deadlines not present in the context.`,
                `- NEVER include promotional/automated spam (JioMart, Bajaj Finance, Star Health, bank offers, templates).`,
                `- WhatsApp formatting ONLY: single *bold* for names/headers, clean blank lines, NO ### headings, NO --- lines, NO [label](url) markdown links (use bare URLs).`,
                `- Keep the total message tight and scannable (under 1,350 characters).`,
              ].join('\n'),
            },
            { role: 'user', content: contextLines },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      });

      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = (data.choices?.[0]?.message?.content || '').trim();
        if (content) {
          return { text: validateAndSanitizeReply(content, now), itemCount: topChats.length };
        }
      }
    } catch {
      // fall through to clean deterministic brief
    }
  }

  // Deterministic fallback brief (zero hallucination, still clean Perisclaw formatting)
  const greeting =
    kind === 'morning'
      ? `Morning, ${firstName}.`
      : kind === 'evening'
        ? `Evening, ${firstName}.`
        : `*Your week in review*`;

  const lines: string[] = [greeting, ''];
  if (topChats.length > 0) {
    lines.push(`*Waiting on you (${ranked.totalNeedsYou}):*`);
    topChats.slice(0, 5).forEach((c, idx) => {
      const phoneTag = !c.isGroup && c.phone ? ` (+${c.phone})` : '';
      lines.push(
        `${idx + 1}. *${c.name}*${phoneTag} — "${redactSecrets(c.lastMessage || '').replace(/\s+/g, ' ').slice(0, 110)}"`
      );
    });
  } else {
    lines.push(`All clear — no human chats waiting on your reply right now.`);
  }

  if (exposedSecrets.length > 0) {
    lines.push(
      '',
      `⚠️ *Security alert:* Exposed *${exposedSecrets[0].secretType}* found in *${exposedSecrets[0].chatName}* — rotate it first. Want me to ask them to delete that message?`
    );
  }
  if (openCommitments.length > 0) {
    lines.push('', `*Open Commitments & Deadlines (${openCommitments.length}):*`);
    openCommitments.slice(0, 4).forEach((m) => {
      lines.push(`• *${m.title}* (${m.chatName}${m.dueLabel ? ` — ${m.dueLabel}` : ''})`);
    });
  }
  if (leadsSummary.uniqueLeadsCount > 0) {
    lines.push('', `*Leads:* ${leadsSummary.uniqueLeadsCount} unique lead(s) ${kind === 'weekly' ? 'this week' : 'today'}.`);
  }
  if (!googleConnected && kind === 'morning') {
    lines.push('', `Google Calendar & Gmail aren't linked yet — connect in 1 tap:\n${connectUrl}`);
  }
  lines.push('', `_Reply e.g. "draft 1" or "1 done" anytime._`);

  return { text: validateAndSanitizeReply(lines.join('\n'), now), itemCount: topChats.length };
}

/**
 * Perisclaw-style Daytime Smart Hourly Pulse:
 * Runs during working hours (09:30–19:30 IST). Stays completely silent if nothing new happened,
 * and proactively pings the owner ONLY when genuinely new unanswered human messages arrived —
 * optionally attaching 1 ready-to-approve 👍 draft card for the top priority 1-to-1 message!
 */
export async function generateSmartHourlyPulse(params: {
  state: ClawWorkspace;
  userId: string;
  force?: boolean;
}): Promise<{
  shouldSend: boolean;
  text?: string;
  stagedDraft?: ApprovalDraft;
  notifiedCount: number;
}> {
  const { state, force } = params;
  const now = new Date();
  const nowMs = now.getTime();
  const firstName = (state.settings.ownerName || 'there').trim().split(/\s+/)[0] || 'there';
  const ownerName = state.settings.ownerName || 'You';
  const humanChats = getRealHumanChats(state);

  if (!Array.isArray(state.proactiveNotifiedChatKeys)) {
    state.proactiveNotifiedChatKeys = [];
  }
  const notifiedSet = new Set(state.proactiveNotifiedChatKeys);

  // Find genuinely NEW unanswered human chats from the last 18 hours (or top 3 if force=true)
  const freshWaiting = humanChats
    .filter((c) => {
      if (c.triage !== 'needs_you' || c.taskDone) return false;
      if (c.snoozedUntil && Date.parse(c.snoozedUntil) > nowMs) return false;
      const tsMs = Date.parse(c.lastTimestamp || '') || 0;
      if (!force && nowMs - tsMs > 18 * 60 * 60 * 1000) return false;
      const key = `${c.id}:${tsMs}`;
      if (!force && notifiedSet.has(key)) return false;
      return Boolean((c.lastMessage || '').trim());
    })
    .sort((a, b) => Date.parse(b.lastTimestamp || '0') - Date.parse(a.lastTimestamp || '0'))
    .slice(0, 5);

  if (freshWaiting.length === 0) {
    return { shouldSend: false, notifiedCount: 0 };
  }

  // Record keys so we never spam the exact same unread message twice
  for (const c of freshWaiting) {
    const tsMs = Date.parse(c.lastTimestamp || '') || 0;
    state.proactiveNotifiedChatKeys.push(`${c.id}:${tsMs}`);
  }
  if (state.proactiveNotifiedChatKeys.length > 250) {
    state.proactiveNotifiedChatKeys = state.proactiveNotifiedChatKeys.slice(-250);
  }

  // Update lastBriefItems so user can immediately reply "draft 1" or "1 done"
  state.lastBriefItems = freshWaiting.map((c, idx) => ({
    index: idx + 1,
    chatId: c.id,
    chatName: c.name,
    title: redactSecrets(c.lastMessage || '').slice(0, 90),
  }));

  // Pick #1 real 1-to-1 DM candidate for an automatic Perisclaw-style ready-to-approve 👍 draft card
  const dmCandidate = freshWaiting.find(
    (c) =>
      !c.isGroup &&
      c.phone &&
      c.phone.length >= 10 &&
      c.permission === 'read_write' &&
      !(state.approvals || []).some((a) => a.status === 'pending' && a.targetPhone.endsWith(c.phone.slice(-10)))
  );

  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  let stagedDraft: ApprovalDraft | undefined;

  if (dmCandidate && apiKey && state.settings.proactiveDraftSuggestions !== false) {
    try {
      const voice = buildOwnerWritingVoice(state);
      const excerpt = formatThreadExcerpt(dmCandidate, ownerName, 6);
      const draftRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.25,
          max_tokens: 130,
          messages: [
            {
              role: 'system',
              content: `You are ${ownerName}'s WhatsApp executive assistant. Draft ONE short, natural, polite reply directly to ${dmCandidate.name} based on their latest message. Match the owner's writing voice:\n${voice}\nReturn ONLY the reply text (no quotes). If the message is just a sticker/emoji/URL that needs no reply, return exactly SKIP.`,
            },
            { role: 'user', content: `Thread with ${dmCandidate.name}:\n${excerpt}` },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (draftRes.ok) {
        const dJson = (await draftRes.json().catch(() => ({}))) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const body = (dJson.choices?.[0]?.message?.content || '').trim().replace(/^["']|["']$/g, '');
        if (body && body !== 'SKIP' && body.length >= 4) {
          stagedDraft = {
            id: `pulse-${Date.now()}`,
            channel: 'whatsapp',
            targetPhone: dmCandidate.phone.length === 10 ? `91${dmCandidate.phone}` : dmCandidate.phone,
            targetName: dmCandidate.name,
            message: body,
            reason: `Suggested reply to ${dmCandidate.name}'s latest message`,
            source: 'automation',
            status: 'pending',
            createdAt: now.toISOString(),
          };
          state.approvals.unshift(stagedDraft);
        }
      }
    } catch {
      // non-fatal — still send the pulse summary cleanly
    }
  }

  const timeIst = now.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const lines: string[] = [
    `*Quick Check-In (${timeIst} IST)* — ${freshWaiting.length} new message${freshWaiting.length === 1 ? '' : 's'} waiting on you, ${firstName}:`,
    '',
  ];

  freshWaiting.forEach((c, idx) => {
    const tag = !c.isGroup && c.phone ? ` (+${c.phone})` : c.isGroup ? ' [Group]' : '';
    const snippet = redactSecrets(c.lastMessage || '').replace(/\s+/g, ' ').slice(0, 125);
    lines.push(`${idx + 1}. *${c.name}*${tag} — "${snippet}"`);
  });

  if (stagedDraft) {
    lines.push('', formatPerisclawDraftCard(stagedDraft));
  } else {
    lines.push('', `_Reply "draft 1", "1 done", or tell me how you'd like to handle these._`);
  }

  return {
    shouldSend: true,
    text: validateAndSanitizeReply(lines.join('\n'), now),
    stagedDraft,
    notifiedCount: freshWaiting.length,
  };
}
