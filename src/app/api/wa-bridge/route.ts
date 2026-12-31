import { NextRequest, NextResponse } from 'next/server';
import { getRequestUserId } from '@/lib/tenants';

export const dynamic = 'force-dynamic';

const WORKER_BASE_URL = process.env.WA_WORKER_URL || 'http://127.0.0.1:3011';

const ALLOWED_POST_ACTIONS = new Set([
  'open',
  'reset-session',
  'send-direct',
  'post-status',
  'create-group',
  'group-participants',
  'send-document',
  'send-poll',
  'send-location',
  'chat-action',
  'send-batch',
  'sync-chats',
  'sync-chat',
  'fetch-chat-history',
  'run-briefing-now',
]);

export async function GET(req: NextRequest) {
  const userId = getRequestUserId(req);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(`${WORKER_BASE_URL}/status?userId=${encodeURIComponent(userId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return NextResponse.json(
        { ok: false, running: false, waLoggedIn: false, waState: 'offline', ...data },
        { status: 200 }
      );
    }
    return NextResponse.json(data, { status: 200 });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        running: false,
        waLoggedIn: false,
        waState: 'offline',
      },
      { status: 200 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const rawAction = String(body.action || body.endpoint || '').replace(/^\/+/, '').trim();
  if (!ALLOWED_POST_ACTIONS.has(rawAction)) {
    return NextResponse.json(
      {
        ok: false,
        error: `Unsupported action "${rawAction}". Allowed: ${Array.from(ALLOWED_POST_ACTIONS).join(', ')}`,
      },
      { status: 400 }
    );
  }

  const userId = getRequestUserId(req);
  const forwardPayload: Record<string, unknown> = { ...body, userId };
  delete forwardPayload.action;
  delete forwardPayload.endpoint;

  const controller = new AbortController();
  const timeoutMs =
    rawAction === 'sync-chat' || rawAction === 'sync-chats'
      ? 60000
      : rawAction === 'reset-session' || rawAction === 'send-direct'
        ? 45000
        : 25000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${WORKER_BASE_URL}/${rawAction}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(forwardPayload),
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({ ok: res.ok }));
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        running: false,
        waLoggedIn: false,
        error: err instanceof Error ? err.message : 'WhatsApp worker is offline',
      },
      { status: 503 }
    );
  } finally {
    clearTimeout(timer);
  }
}
