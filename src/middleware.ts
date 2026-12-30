import { NextRequest, NextResponse } from 'next/server';

function isInternalLoopbackRequest(req: NextRequest): boolean {
  // Never trust loopback when proxied through Cloudflare / Caddy / external host
  if (req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')) {
    return false;
  }
  const host = (req.headers.get('host') || '').toLowerCase();
  return host.startsWith('127.0.0.1:') || host.startsWith('localhost:') || host === '127.0.0.1' || host === 'localhost';
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const token = req.cookies.get('qclaw_session')?.value;
  const hasSessionCookie = Boolean(token && token.includes('.'));

  // Protect authenticated UI routes (/today and /browser)
  if (
    pathname === '/today' ||
    pathname.startsWith('/today/') ||
    pathname === '/browser' ||
    pathname.startsWith('/browser/')
  ) {
    if (!hasSessionCookie) {
      const loginUrl = new URL('/login', req.url);
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // Protect private API routes from unauthenticated external callers (allow internal localhost worker calls)
  const isPrivateApi =
    pathname === '/api/browser' ||
    pathname.startsWith('/api/browser/') ||
    pathname === '/api/agent' ||
    pathname.startsWith('/api/agent/') ||
    pathname === '/api/workspace' ||
    pathname.startsWith('/api/workspace/') ||
    pathname === '/api/skills' ||
    pathname.startsWith('/api/skills/') ||
    pathname === '/api/matters' ||
    pathname.startsWith('/api/matters/') ||
    pathname === '/api/context' ||
    pathname.startsWith('/api/context/') ||
    ((pathname === '/api/wa-bridge' || pathname.startsWith('/api/wa-bridge/')) &&
      !pathname.startsWith('/api/wa-bridge/media/'));

  if (isPrivateApi && !hasSessionCookie && !isInternalLoopbackRequest(req)) {
    return NextResponse.json({ ok: false, error: 'Authentication required. Please sign in at /login.' }, { status: 401 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/today',
    '/today/:path*',
    '/browser',
    '/browser/:path*',
    '/api/browser/:path*',
    '/api/agent/:path*',
    '/api/workspace/:path*',
    '/api/skills/:path*',
    '/api/matters/:path*',
    '/api/context/:path*',
    '/api/wa-bridge/:path*',
  ],
};
