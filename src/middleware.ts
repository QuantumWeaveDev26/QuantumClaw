import { NextRequest, NextResponse } from 'next/server';

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname === '/today' || pathname.startsWith('/today/')) {
    const token = req.cookies.get('qclaw_session')?.value;
    if (!token || !token.includes('.')) {
      const loginUrl = new URL('/login', req.url);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/today', '/today/:path*'],
};
