import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateTenantUser,
  registerTenantUser,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from '@/lib/tenants';
import { getWorkspace, saveWorkspace } from '@/lib/store';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: 'login' | 'signup';
      name?: string;
      email?: string;
      password?: string;
      phone?: string;
      mode?: string;
    };

    const isSignup = body.action === 'signup' || body.mode === 'signup';
    const result = isSignup
      ? registerTenantUser({
          name: body.name || '',
          email: body.email || '',
          phone: body.phone || '',
          password: body.password || '',
        })
      : authenticateTenantUser({
          email: body.email,
          password: body.password,
          phone: body.phone,
          mode: body.mode,
        });

    if (!result.ok || !result.user) {
      return NextResponse.json(
        { ok: false, error: result.error || 'Authentication failed.' },
        { status: isSignup ? 400 : 401 }
      );
    }

    const user = result.user;

    // Initialize isolated workspace for newly signed-up tenants immediately
    if (isSignup) {
      const ws = getWorkspace(user.id);
      ws.settings.ownerName = user.name;
      ws.settings.ownerPhone = user.phone;
      ws.settings.authorizedPhones = [{ phone: user.phone, name: user.name, role: 'Owner' }];
      ws.automations = (ws.automations || []).map((a) => ({
        ...a,
        targetPhones: [user.phone],
      }));
      saveWorkspace(ws, user.id);
    }

    const token = signSessionToken(user);
    const res = NextResponse.json({
      ok: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 86400,
    });
    return res;
  } catch {
    return NextResponse.json({ ok: false, error: 'Authentication failed' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = verifySessionToken(token);
  if (!session) {
    return NextResponse.json({ ok: false, authenticated: false });
  }
  return NextResponse.json({ ok: true, authenticated: true, user: session });
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, '', { httpOnly: true, path: '/', maxAge: 0 });
  return res;
}
