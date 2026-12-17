import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { ApprovalDraft, ClawMatter, TriageBucket } from '@/lib/types';
import {
  formatPerisclawDraftCard,
  isMetaCloudConfigured,
  sendMetaCloudProactive,
} from '@/lib/meta-cloud-wa';
import { isPromotionalChat } from '@/lib/promo-filter';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const skipNotify = req.nextUrl.searchParams.get('notify') === '0';
  const userId = getRequestUserId(req);
  const workspace = getWorkspace(userId);
  const openaiKey = process.env.OPENAI_API_KEY || workspace.settings.openaiApiKey || '';

  // Pick top 22 active real human / work chats (strictly ignore ALL promotional/OTP/automated bots & blocked/archived chats)
  const candidates = workspace.chats
    .filter((c) => {
      if (c.permission === 'blocked' || c.archived) return false;
      if (isPromotionalChat(c, workspace.settings.ownerPhone)) return false;
      return (c.messages || []).length > 0;
    })
    .slice(0, 22);

  if (candidates.length === 0) {
    return NextResponse.json({ ok: true, matters: [], count: 0 });
  }

  const nowIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const digest = candidates
    .map((c) => {
      const recent = (c.messages || [])
        .slice(-6)
        .map((m) => {
          const who = m.direction === 'outbound' ? 'You' : m.senderName || c.name;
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
          return `  [${ts}] ${who}: ${m.body.replace(/\s+/g, ' ').slice(0, 180)}`;
        })
        .join('\n');
      return `CHAT_ID: ${c.id} | NAME: ${c.name}\n${recent}`;
    })
    .join('\n\n');

  let extracted: Array<{
    chatId: string;
    title: string;
    summary: string;
    suggestedReply?: string;
    bucket: TriageBucket;
    dueLabel?: string;
  }> = [];

  if (openaiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `You are Qone (like Perisclaw), an executive assistant extracting ONLY real, actionable open matters from WhatsApp chats.
Current IST time: ${nowIst}.
Rules:
- Ignore spam, automated alerts, OTPs, deleted messages, and casual closed chats ("ok", "thanks").
- Extract 5 to 12 real open matters across the provided chats (you may extract 2 matters from the same chat if there are 2 distinct topics).
- For each matter return JSON in {"matters":[...]} with:
  - chatId: exact CHAT_ID from input
  - title: crisp 3-6 word action title (e.g., "Meenakshi college demo access", "CRM features from Kit", "Clarification after hello")
  - summary: 1 concise sentence explaining what happened and what is needed (max 90 chars)
  - bucket: "needs_you" (they asked/replied and you need to act), "waiting" (you asked and are waiting on them), or "later" (low priority / FYI)
  - dueLabel: optional short string like "Due today" or "Tomorrow" ONLY if a real deadline is mentioned
  - suggestedReply: for "needs_you" matters, write a crisp, natural, ready-to-send WhatsApp reply in the user's exact tone (warm, concise, human â€” never robotic) so they can approve and send with 1 tap`,
            },
            { role: 'user', content: digest },
          ],
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        const rawText = json.choices?.[0]?.message?.content || '{}';
        const parsed = JSON.parse(rawText) as { matters?: typeof extracted };
        if (Array.isArray(parsed.matters)) {
          extracted = parsed.matters;
        }
      }
    } catch {
      // fall back below
    }
  }

  // Deterministic fallback if OpenAI call failed
  if (extracted.length === 0) {
    extracted = candidates.slice(0, 8).map((c) => ({
      chatId: c.id,
      title: `Follow up with ${c.name}`,
      summary: (c.lastMessage || 'Recent conversation requires attention').slice(0, 90),
      bucket: c.lastDirection === 'inbound' ? 'needs_you' : 'waiting',
    }));
  }

  const chatById = new Map(workspace.chats.map((c) => [c.id, c]));
  const existingDone = new Set(
    (workspace.matters || []).filter((m) => m.done).map((m) => `${m.chatId}::${m.title.toLowerCase()}`)
  );

  const nowIso = new Date().toISOString();
  const matters: ClawMatter[] = [];
  const newlyStagedDrafts: ApprovalDraft[] = [];
  for (let i = 0; i < extracted.length; i++) {
    const item = extracted[i];
    const chat = chatById.get(item.chatId);
    if (!chat) continue;
    const bucket: TriageBucket =
      item.bucket === 'waiting' || item.bucket === 'later' ? item.bucket : 'needs_you';
    const key = `${chat.id}::${String(item.title || '').toLowerCase()}`;
    matters.push({
      id: `matter-${chat.id}-${i}`,
      title: String(item.title || chat.name).trim(),
      summary: String(item.summary || chat.lastMessage || '').trim(),
      chatId: chat.id,
      chatName: chat.name,
      avatarUrl: chat.avatarUrl,
      bucket,
      dueLabel: item.dueLabel ? String(item.dueLabel).trim() : undefined,
      done: existingDone.has(key),
      updatedAt: chat.lastTimestamp || nowIso,
    });

    // Also stage a Perisclaw-style Suggested Reply Approval Draft for needs_you matters (never auto-sent!)
    if (bucket === 'needs_you' && item.suggestedReply && chat.phone && chat.permission === 'read_write') {
      const alreadyPending = workspace.approvals.some(
        (a) => a.status === 'pending' && a.targetPhone === chat.phone
      );
      if (!alreadyPending) {
        const newDraft: ApprovalDraft = {
          id: `draft-${chat.id}-${Date.now()}-${i}`,
          channel: 'whatsapp',
          targetPhone: chat.phone,
          targetName: chat.name,
          message: String(item.suggestedReply).trim(),
          reason: `${String(item.title || '').trim()} — ${String(item.summary || '').trim()}`,
          source: 'web_agent',
          status: 'pending',
          createdAt: nowIso,
        };
        workspace.approvals.unshift(newDraft);
        newlyStagedDrafts.push(newDraft);
      }
    }
  }

  // Proactively push up to 3 new Perisclaw-style draft cards via Qone (+91 91879 51540) to the owner
  let pushedToQone = 0;
  const ownerPhone = (workspace.settings.ownerPhone || '').replace(/[^\d]/g, '');
  if (!skipNotify && ownerPhone && isMetaCloudConfigured() && newlyStagedDrafts.length > 0) {
    for (const draft of newlyStagedDrafts.slice(0, 3)) {
      const cardText = formatPerisclawDraftCard(draft);
      const res = await sendMetaCloudProactive(ownerPhone, cardText).catch(() => ({
        ok: false,
        messageId: undefined,
      }));
      if (res.ok) {
        draft.metaMessageId = res.messageId;
        draft.notifiedAt = new Date().toISOString();
        // Record in agentHistory so follow-up draft edits ("ask him for 30 rupees instead") always know who it's for!
        if (!Array.isArray(workspace.agentHistory)) workspace.agentHistory = [];
        workspace.agentHistory.push({
          role: 'assistant',
          text: `Draft for ${draft.targetName} (+${draft.targetPhone}) — ${draft.reason}: "${draft.message}"`,
          time: new Date().toISOString(),
        });
        if (workspace.agentHistory.length > 24) {
          workspace.agentHistory = workspace.agentHistory.slice(-24);
        }
        pushedToQone++;
      }
    }
  }

  workspace.matters = matters;
  saveWorkspace(workspace, userId);

  return NextResponse.json({
    ok: true,
    count: matters.length,
    pushedToQone,
    matters,
    workspace,
  });
}
