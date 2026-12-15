import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

const COOKIE_NAME = 'qclaw_session';
const SECRET = process.env.QCLAW_AUTH_SECRET || 'quantumclaw_hmac_secret_2026_v1';

function sign(payload: string) {
  return crypto.createHmac('sha256', SECRET).update(payload).digest('hex');
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { email?: string; password?: string; phone?: string; mode?: string };
    const adminEmail = (process.env.QCLAW_ADMIN_EMAIL || 'naveen@qwai.agentarjun.tech').toLowerCase();
    const adminPass = process.env.QCLAW_ADMIN_PASSWORD || 'QuantumClaw@2026!';

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const phone = String(body.phone || '').replace(/\D/g, '');

    let user: { email: string; name: string; phone?: string } | null = null;

    if (body.mode === 'google_demo') {
      user = { email: adminEmail, name: 'Naveen Reddy', phone: '919380815125' };
    } else if (body.mode === 'whatsapp' && phone.length >= 10) {
      user = { email: `${phone}@whatsapp.quantumclaw`, name: 'WhatsApp User', phone };
    } else if (email === adminEmail && password === adminPass) {
      user = { email, name: 'Naveen Reddy', phone: '919380815125' };
    } else if (email && password.length >= 4) {
      // Allow team/trial sign-in with valid email + password for internal testing
      const namePart = email.split('@')[0].replace(/[._-]+/g, ' ');
      const displayName = namePart.charAt(0).toUpperCase() + namePart.slice(1);
      user = { email, name: displayName };
    }

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Invalid credentials. Enter a valid email & password or WhatsApp number.' }, { status: 401 });
    }

    const payload = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + 14 * 86400 * 1000 })).toString('base64url');
    const token = `${payload}.${sign(payload)}`;

    const res = NextResponse.json({ ok: true, user });
    res.cookies.set(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 14 * 86400,
    });
    return res;
  } catch {
    return NextResponse.json({ ok: false, error: 'Login failed' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(COOKIE_NAME)?.value;
  if (!token || !token.includes('.')) {
    return NextResponse.json({ ok: false, authenticated: false });
  }
  const [payload, sig] = token.split('.');
  if (!payload || !sig || sign(payload) !== sig) {
    return NextResponse.json({ ok: false, authenticated: false });
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      email: string;
      name: string;
      phone?: string;
      exp: number;
    };
    if (Date.now() > decoded.exp) {
      return NextResponse.json({ ok: false, authenticated: false });
    }
    return NextResponse.json({ ok: true, authenticated: true, user: decoded });
  } catch {
    return NextResponse.json({ ok: false, authenticated: false });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE_NAME, '', { httpOnly: true, path: '/', maxAge: 0 });
  return res;
}
