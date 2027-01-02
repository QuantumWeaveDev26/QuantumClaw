import { NextRequest, NextResponse } from 'next/server';

const INTERNAL_WORKER_SECRET =
  process.env.QCLAW_INTERNAL_SECRET ||
  `${process.env.QCLAW_AUTH_SECRET || 'Q1_hmac_secret_2026_v1'}:internal_worker`;

function isInternalLoopbackRequest(req: NextRequest): boolean {
  // Never trust internal header when proxied through Cloudflare
  if (req.headers.get('cf-connecting-ip')) {
    return false;
  }
  const secret = req.headers.get('x-qone-internal-secret');
  if (secret && secret === INTERNAL_WORKER_SECRET) {
    return true;
  }
  if (req.headers.get('x-forwarded-for')) {
    return false;
  }
  const host = (req.headers.get('host') || '').toLowerCase();
  return host.startsWith('127.0.0.1:') || host.startsWith('localhost:') || host === '127.0.0.1' || host === 'localhost';
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Always allow public health, mobile version check, APK download, PWA manifest, Digital Asset Links, Service Worker, and legal pages
  if (
    pathname === '/api/health' ||
    pathname === '/api/mobile/version' ||
    pathname === '/qone-autopilot.apk' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js' ||
    pathname.startsWith('/.well-known/') ||
    pathname === '/privacy' ||
    pathname === '/terms'
  ) {
    return NextResponse.next();
  }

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
    pathname === '/api/mobile' ||
    pathname.startsWith('/api/mobile/') ||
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
    '/api/mobile/:path*',
    '/api/skills/:path*',
    '/api/matters/:path*',
    '/api/context/:path*',
    '/api/wa-bridge/:path*',
  ],
};
