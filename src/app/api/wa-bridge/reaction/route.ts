import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { sendMetaCloudProactive } from '@/lib/meta-cloud-wa';
import { WikiEntry } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Handles WhatsApp message reactions from Baileys (e.g., reacting 📎 on ANY message in ANY chat
 * automatically files it into the user's Personal Wiki and confirms via Qone).
 */
export async function POST(req: NextRequest) {
  let body: {
    emoji?: string;
    chatId?: string;
    chatName?: string;
    messageBody?: string;
    senderName?: string;
    timestamp?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  if (body.emoji !== '📎' || !body.messageBody?.trim()) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const userId = getRequestUserId(req);
  const state = getWorkspace(userId);
  const text = body.messageBody.trim();
  const urlMatch = text.match(/https?:\/\/\S+/i);
  const chatName = (body.chatName || 'WhatsApp').trim();
  const sender = (body.senderName || chatName).trim();

  const entry: WikiEntry = {
    id: `wiki-${Date.now()}`,
    title: `${chatName}: ${text.slice(0, 56)}${text.length > 56 ? '…' : ''}`,
    category: urlMatch ? 'Link' : 'Note',
    content: `[From ${sender} in ${chatName}] ${text}`,
    url: urlMatch ? urlMatch[0] : undefined,
    tags: Array.from(
      new Set([
        'clip',
        ...chatName
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, '')
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .slice(0, 3),
      ])
    ),
    createdAt: new Date().toISOString(),
  };

  state.wiki.unshift(entry);
  saveWorkspace(state, userId);

  const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
  if (ownerPhone) {
    await sendMetaCloudProactive(
      ownerPhone,
      `📎 *Saved to Personal Wiki*\n• *${entry.title}*\n• ${text.slice(0, 220)}`
    ).catch(() => {});
  }

  return NextResponse.json({ ok: true, wikiId: entry.id });
}
