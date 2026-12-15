import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { ClawChat, TriageBucket } from '@/lib/types';

export const dynamic = 'force-dynamic';

interface IncomingChatMessage {
  id?: string;
  direction?: 'inbound' | 'outbound';
  body?: string;
  timestamp?: string;
  isVoiceNote?: boolean;
}

interface IncomingChatPayload {
  id?: string;
  name?: string;
  phone?: string;
  isGroup?: boolean;
  lastMessage?: string;
  lastDirection?: 'inbound' | 'outbound';
  lastTimestamp?: string;
  messages?: IncomingChatMessage[];
}

const WAITING_CUE_REGEX =
  /\?|please|confirm|let me know|revert|update|share|send|tomorrow|today|eod|check|call|meeting|proposal|quote|invoice|sign|waiting|pending|follow\s?up|will get back|by\s+\d/i;

function classifyTriage(
  lastDirection: 'inbound' | 'outbound',
  lastMessage: string
): { triage: TriageBucket; commitmentNote?: string } {
  const cleanMsg = (lastMessage || '').trim();

  if (lastDirection === 'inbound') {
    return {
      triage: 'needs_you',
      commitmentNote: cleanMsg ? 'Inbound message awaiting your reply' : 'Unanswered inbound message',
    };
  }

  if (lastDirection === 'outbound' && WAITING_CUE_REGEX.test(cleanMsg)) {
    return {
      triage: 'waiting',
      commitmentNote: cleanMsg.includes('?')
        ? 'Waiting on their answer to your question'
        : 'Waiting on follow-up / commitment confirmation',
    };
  }

  return {
    triage: 'later',
  };
}

function normalizeChatId(chat: IncomingChatPayload): string {
  if (chat.id && chat.id.trim()) return chat.id.trim();
  const digits = String(chat.phone || '').replace(/[^\d]/g, '');
  if (digits.length >= 10) return digits;
  const slug = String(chat.name || 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `chat-${slug || 'unknown'}`;
}

export async function POST(req: NextRequest) {
  let payload: { chats?: IncomingChatPayload[] } = {};
  try {
    payload = (await req.json()) as { chats?: IncomingChatPayload[] };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const incoming = Array.isArray(payload.chats) ? payload.chats : [];
  const workspace = getWorkspace();
  const excludeGroups = workspace.settings.excludeGroups;

  const existingById = new Map<string, ClawChat>();
  for (const chat of workspace.chats) {
    existingById.set(chat.id, chat);
  }

  let syncedCount = 0;
  let skippedBlocked = 0;
  let skippedGroups = 0;

  for (const raw of incoming) {
    const isGroup = Boolean(raw.isGroup);
    if (excludeGroups && isGroup) {
      skippedGroups++;
      continue;
    }

    const id = normalizeChatId(raw);
    const existing = existingById.get(id);

    // Respect per-chat Privacy Firewall: never ingest messages for blocked chats
    if (existing?.permission === 'blocked') {
      skippedBlocked++;
      continue;
    }

    const name = String(raw.name || existing?.name || id).trim();
    const phone = String(raw.phone || existing?.phone || '').replace(/[^\d]/g, '');
    const lastDirection: 'inbound' | 'outbound' =
      raw.lastDirection === 'outbound' ? 'outbound' : 'inbound';
    const lastMessage = String(raw.lastMessage ?? existing?.lastMessage ?? '').trim();
    const lastTimestamp = raw.lastTimestamp || new Date().toISOString();

    const { triage, commitmentNote } = classifyTriage(lastDirection, lastMessage);

    // Merge messages while deduplicating by id or timestamp+body
    const mergedMessages = [...(existing?.messages || [])];
    const seenMsgKeys = new Set(
      mergedMessages.map((m) => `${m.id}::${m.direction}::${m.body}`)
    );

    if (Array.isArray(raw.messages) && raw.messages.length > 0) {
      for (const m of raw.messages) {
        const body = String(m.body || '').trim();
        if (!body) continue;
        const dir: 'inbound' | 'outbound' = m.direction === 'outbound' ? 'outbound' : 'inbound';
        const msgId = m.id || `${m.timestamp || lastTimestamp}-${dir}-${body.slice(0, 16)}`;
        const key = `${msgId}::${dir}::${body}`;
        if (!seenMsgKeys.has(key)) {
          seenMsgKeys.add(key);
          mergedMessages.push({
            id: msgId,
            direction: dir,
            body,
            timestamp: m.timestamp || lastTimestamp,
            ...(m.isVoiceNote ? { isVoiceNote: true } : {}),
          });
        }
      }
    } else if (lastMessage) {
      const lastExisting = mergedMessages[mergedMessages.length - 1];
      if (!lastExisting || lastExisting.body !== lastMessage || lastExisting.direction !== lastDirection) {
        mergedMessages.push({
          id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          direction: lastDirection,
          body: lastMessage,
          timestamp: lastTimestamp,
        });
      }
    }

    const updatedChat: ClawChat = {
      id,
      name,
      phone,
      isGroup,
      permission: existing?.permission || 'read_write',
      triage,
      commitmentNote: commitmentNote || existing?.commitmentNote,
      lastMessage,
      lastDirection,
      lastTimestamp,
      messages: mergedMessages.slice(-30),
    };

    existingById.set(id, updatedChat);
    syncedCount++;
  }

  workspace.chats = Array.from(existingById.values())
    .sort((a, b) => Date.parse(b.lastTimestamp || '0') - Date.parse(a.lastTimestamp || '0'))
    .slice(0, 200);

  saveWorkspace(workspace);

  const counts = {
    needs_you: workspace.chats.filter((c) => c.permission !== 'blocked' && c.triage === 'needs_you').length,
    waiting: workspace.chats.filter((c) => c.permission !== 'blocked' && c.triage === 'waiting').length,
    later: workspace.chats.filter((c) => c.permission !== 'blocked' && c.triage === 'later').length,
  };

  return NextResponse.json({
    ok: true,
    syncedCount,
    skippedBlocked,
    skippedGroups,
    totalChats: workspace.chats.length,
    counts,
  });
}
