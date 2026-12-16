import { NextRequest, NextResponse } from 'next/server';
import { getRequestUserId } from '@/lib/tenants';

export const dynamic = 'force-dynamic';

const WORKER_BASE_URL = process.env.WA_WORKER_URL || 'http://127.0.0.1:3011';

export async function GET(req: NextRequest) {
  const userId = getRequestUserId(req);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${WORKER_BASE_URL}/qr?userId=${encodeURIComponent(userId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ ok: false, error: 'QR capture unavailable' }));
      return NextResponse.json(errBody, {
        status: res.status,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    const buffer = await res.arrayBuffer();
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'WhatsApp worker is offline',
      },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } finally {
    clearTimeout(timer);
  }
}
