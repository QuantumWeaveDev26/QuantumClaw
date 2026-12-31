import { ApprovalDraft, ClawChat, ClawMatter, ClawWorkspace, TriageBucket } from './types';
import { isBusinessLeadAlertChat, isPromotionalChat } from './promo-filter';
import { redactSecrets, scanExposedSecretsInChats, type ExposedSecretFinding } from './secret-guard';
import { buildOwnerWritingVoice } from './writing-voice';

function normalizeKey(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getRealHumanChats(state: ClawWorkspace): ClawChat[] {
  const ownerPhone = (state.settings.ownerPhone || '').replace(/\D/g, '');
  return (state.chats || []).filter(
    (c) =>
      c &&
      c.permission !== 'blocked' &&
      !c.archived &&
      !isPromotionalChat(c, ownerPhone) &&
      !isBusinessLeadAlertChat(c.name, c.phone, c.lastMessage) &&
      (c.messages || []).length > 0
  );
}

/**
 * Auto-closes open commitments whose thread received a clear resolving outbound reply
 * from the owner AFTER the commitment was created/updated.
 */
export function autoCloseResolvedCommitments(state: ClawWorkspace): number {
  if (!Array.isArray(state.matters) || state.matters.length === 0) return 0;
  const chatById = new Map<string, ClawChat>();
  for (const c of state.chats || []) {
    chatById.set(c.id, c);
  }

  let closedCount = 0;
  const nowIso = new Date().toISOString();

  for (const m of state.matters) {
    if (m.done) continue;
    const chat = chatById.get(m.chatId);
    if (!chat) continue;
    const matterUpdatedMs = Date.parse(m.updatedAt || '') || 0;
    const msgs = chat.messages || [];

    // Look for an outbound message AFTER the matter's evidence / updated timestamp
    const newerOutbound = msgs.filter((msg) => {
      if (msg.direction !== 'outbound') return false;
      const ts = Date.parse(msg.timestamp || '') || 0;
      return ts > matterUpdatedMs + 60_000;
    });

    if (newerOutbound.length > 0) {
      const combined = newerOutbound.map((x) => x.body || '').join(' ');
      const looksSubstantive =
        combined.length >= 12 ||
        /\b(done|sent|shared|booked|scheduled|fixed|completed|updated|uploaded|attached|resolved|sorted|paid|confirmed|here\s+is|meet\.google\.com)\b/i.test(
          combined
        );
      if (looksSubstantive && m.bucket === 'needs_you') {
        m.done = true;
        m.resolvedAt = nowIso;
        closedCount++;
      }
    }
  }
  return closedCount;
}

/**
 * Persistent Cross-Day Commitment & Deadline Tracker:
 * Scans active human WhatsApp threads to extract real promises, deadlines, overdue requests,
 * and pending deliverables into `state.matters` without duplicating existing open or resolved items.
 */
export async function syncCrossDayCommitments(
  state: ClawWorkspace,
  opts?: { force?: boolean }
): Promise<{ added: number; closed: number; totalOpen: number }> {
  if (!Array.isArray(state.matters)) state.matters = [];

  const closed = autoCloseResolvedCommitments(state);
  const nowMs = Date.now();
  const lastScanMs = state.lastCommitmentScanAt ? Date.parse(state.lastCommitmentScanAt) : 0;
  if (!opts?.force && lastScanMs && nowMs - lastScanMs < 25 * 60_000) {
    return {
      added: 0,
      closed,
      totalOpen: state.matters.filter((m) => !m.done).length,
    };
  }

  state.lastCommitmentScanAt = new Date(nowMs).toISOString();

  const candidates = getRealHumanChats(state)
    .sort((a, b) => Date.parse(b.lastTimestamp || '0') - Date.parse(a.lastTimestamp || '0'))
    .slice(0, 22);

  if (candidates.length === 0) {
    return { added: 0, closed, totalOpen: state.matters.filter((m) => !m.done).length };
  }

  const nowIst = new Date(nowMs).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const todayIsoIst = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const digest = candidates
    .map((c) => {
      const recent = (c.messages || [])
        .slice(-7)
        .map((m) => {
          const who = m.direction === 'outbound' ? 'Owner' : m.senderName || c.name;
          const d = new Date(m.timestamp);
          const ts = Number.isNaN(d.getTime())
            ? ''
            : d.toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
              });
          return `  [id=${m.id} | ${ts}] ${who}: ${redactSecrets(m.body || '').replace(/\s+/g, ' ').slice(0, 200)}`;
        })
        .join('\n');
      return `CHAT_ID=${c.id} | NAME=${c.name} | TRIAGE=${c.triage}\n${recent}`;
    })
    .join('\n\n');

  interface RawExtracted {
    chatId: string;
    title: string;
    summary: string;
    bucket: TriageBucket;
    dueLabel?: string;
    dueAtIso?: string;
    evidenceMsgId?: string;
  }

  let extracted: RawExtracted[] = [];
  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();

  if (apiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: [
                `You extract ONLY real, open cross-day commitments, promises, deadlines, pending deliverables, and missing meeting links from WhatsApp threads.`,
                `Current IST time: ${nowIst} (ISO date: ${todayIsoIst}, timezone +05:30).`,
                `Ignore casual chat ("ok", "thanks", stickers, memes, reels without an explicit ask) and ignore anything already resolved/sent by Owner.`,
                `Return JSON {"commitments":[...]} with up to 10 items, each having:`,
                `- chatId: exact CHAT_ID`,
                `- title: crisp 3-7 word action title`,
                `- summary: 1 concise sentence explaining who is waiting and what is needed`,
                `- bucket: "needs_you" (owner must act/reply) or "waiting" (someone else promised/owes owner)`,
                `- dueLabel: short human label like "Today 5 PM IST" or "Fri 2 Jan" ONLY if a deadline/time was explicitly mentioned`,
                `- dueAtIso: exact ISO 8601 datetime with +05:30 offset ONLY if a concrete date/time was explicitly mentioned, else omit`,
                `- evidenceMsgId: exact message id from [id=...]`,
              ].join('\n'),
            },
            { role: 'user', content: digest },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });

      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}') as {
          commitments?: RawExtracted[];
        };
        if (Array.isArray(parsed.commitments)) {
          extracted = parsed.commitments;
        }
      }
    } catch {
      // fall through to deterministic extractor
    }
  }

  // Deterministic fallback extractor (guarantees deadlines/promises work even offline or without API key)
  if (extracted.length === 0) {
    const DEADLINE_REGEX =
      /\b(deadline|due\s+(?:today|tomorrow|by|on)|by\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|meeting\s+link|meet\s+link|call\s+at\s+\d|please\s+(?:share|send|confirm|update|revert)|waiting\s+for|invoice|quotation|proposal|affidavit|filing|notariz)/i;
    for (const c of candidates) {
      const msgs = (c.messages || []).slice(-5);
      const hit = [...msgs].reverse().find((m) => DEADLINE_REGEX.test(m.body || ''));
      if (!hit) continue;
      extracted.push({
        chatId: c.id,
        title: `${c.name}: ${redactSecrets(hit.body || '').replace(/\s+/g, ' ').slice(0, 44)}`,
        summary: redactSecrets(hit.body || '').replace(/\s+/g, ' ').slice(0, 120),
        bucket: hit.direction === 'inbound' ? 'needs_you' : 'waiting',
        evidenceMsgId: hit.id,
      });
    }
  }

  const chatById = new Map(candidates.map((c) => [c.id, c]));
  let added = 0;

  for (const item of extracted) {
    const chat = chatById.get(String(item.chatId || ''));
    if (!chat || !item.title) continue;

    const normTitle = normalizeKey(item.title);
    const alreadyExists = state.matters.some((existing) => {
      if (existing.chatId !== chat.id) return false;
      if (item.evidenceMsgId && existing.evidenceMsgId === item.evidenceMsgId) return true;
      const eNorm = normalizeKey(existing.title);
      return eNorm === normTitle || eNorm.includes(normTitle.slice(0, 22)) || normTitle.includes(eNorm.slice(0, 22));
    });
    if (alreadyExists) continue;

    const validDueIso =
      item.dueAtIso && !Number.isNaN(Date.parse(item.dueAtIso)) ? item.dueAtIso : undefined;

    const matter: ClawMatter = {
      id: `cmt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: String(item.title).trim().slice(0, 80),
      summary: redactSecrets(String(item.summary || item.title)).trim().slice(0, 180),
      chatId: chat.id,
      chatName: chat.name,
      avatarUrl: chat.avatarUrl,
      bucket: item.bucket === 'waiting' ? 'waiting' : 'needs_you',
      ...(item.dueLabel ? { dueLabel: String(item.dueLabel).trim().slice(0, 40) } : {}),
      ...(validDueIso ? { dueAtIso: validDueIso } : {}),
      ...(item.evidenceMsgId ? { evidenceMsgId: String(item.evidenceMsgId) } : {}),
      done: false,
      updatedAt: chat.lastTimestamp || new Date(nowMs).toISOString(),
    };
    state.matters.unshift(matter);
    added++;
  }

  // Keep open matters + recently closed (up to 60 total)
  const openMatters = state.matters.filter((m) => !m.done).slice(0, 40);
  const doneMatters = state.matters.filter((m) => m.done).slice(0, 20);
  state.matters = [...openMatters, ...doneMatters];

  return { added, closed, totalOpen: openMatters.length };
}

/**
 * Checks open cross-day commitments with concrete deadlines (`dueAtIso`) that are due within
 * the next 2 hours or overdue (up to 12 hours), and stages a ready-to-approve 👍 follow-up draft!
 */
export async function buildApproachingDeadlineNudges(
  state: ClawWorkspace
): Promise<Array<{ matter: ClawMatter; text: string; draft?: ApprovalDraft }>> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const chatById = new Map((state.chats || []).map((c) => [c.id, c]));
  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  const voice = buildOwnerWritingVoice(state);
  const results: Array<{ matter: ClawMatter; text: string; draft?: ApprovalDraft }> = [];

  for (const m of state.matters || []) {
    if (m.done || !m.dueAtIso) continue;
    const dueMs = Date.parse(m.dueAtIso);
    if (Number.isNaN(dueMs)) continue;

    // Trigger if deadline is within next 2 hours OR overdue by up to 12 hours
    const diffMs = dueMs - nowMs;
    if (diffMs > 2 * 60 * 60_000 || diffMs < -12 * 60 * 60_000) continue;

    // Do not nudge the same commitment more than once every 6 hours
    const lastNudgeMs = m.nudgedAt ? Date.parse(m.nudgedAt) : 0;
    if (lastNudgeMs && nowMs - lastNudgeMs < 6 * 60 * 60_000) continue;

    m.nudgedAt = nowIso;
    const chat = chatById.get(m.chatId);
    const timingText =
      diffMs <= 0
        ? `Deadline passed (${m.dueLabel || 'due now'})`
        : `Coming up in ${Math.max(5, Math.round(diffMs / 60_000))} min (${m.dueLabel || 'soon'})`;

    let draft: ApprovalDraft | undefined;
    if (chat && !chat.isGroup && chat.phone && chat.phone.length >= 10 && chat.permission === 'read_write') {
      let draftMsg = `Hi ${chat.name}, quick check on "${m.title}" — could you share an update?`;
      if (apiKey) {
        try {
          const r = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              temperature: 0.25,
              max_tokens: 110,
              messages: [
                {
                  role: 'system',
                  content: `Draft ONE crisp, natural WhatsApp follow-up message directly to ${chat.name} about this approaching deadline. Voice:\n${voice}\nReturn ONLY the message text.`,
                },
                { role: 'user', content: `Topic: ${m.title}\nContext: ${m.summary}\nTiming: ${timingText}` },
              ],
            }),
            signal: AbortSignal.timeout(12000),
          });
          if (r.ok) {
            const j = (await r.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }> };
            const body = (j.choices?.[0]?.message?.content || '').trim().replace(/^["']|["']$/g, '');
            if (body.length >= 6) draftMsg = body;
          }
        } catch {
          // keep deterministic draftMsg
        }
      }

      draft = {
        id: `due-${Date.now().toString(36)}`,
        channel: 'whatsapp',
        targetPhone: chat.phone.length === 10 ? `91${chat.phone}` : chat.phone,
        targetName: chat.name,
        message: draftMsg,
        reason: `${timingText}: ${m.title}`,
        source: 'automation',
        status: 'pending',
        createdAt: nowIso,
      };
      state.approvals.unshift(draft);
    }

    const text = draft
      ? `${timingText} — *${m.title}* (${m.chatName})\n${m.summary}\n\nDraft for *${draft.targetName}* (+${draft.targetPhone})\n> ${draft.message}\n\n_React 👍 or reply *send* to send it._`
      : `⏰ *Deadline Watch — ${m.title}*\n• *Chat:* ${m.chatName}\n• *Status:* ${timingText}\n• ${m.summary}\n\n_Reply "done" when handled or tell me what to send._`;

    results.push({ matter: m, text, draft });
    if (results.length >= 2) break;
  }

  return results;
}

/**
 * Returns active (unacknowledged) exposed API key / password warnings across non-blocked chats
 * so Morning & Evening briefings proactively alert the user until rotated & dismissed!
 */
export function getActiveExposedSecretWarnings(
  state: ClawWorkspace
): Array<ExposedSecretFinding & { secretId: string }> {
  const ack = new Set(state.acknowledgedSecretIds || []);
  return scanExposedSecretsInChats(state)
    .map((f) => ({
      ...f,
      secretId: `${f.phone || f.chatName}:${f.secretType}:${f.timestamp}`,
    }))
    .filter((f) => !ack.has(f.secretId))
    .slice(0, 5);
}
