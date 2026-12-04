/**
 * @nexus/web - Next.js Middleware for httpOnly JWT Route Protection
 * Phase 49: Protected routes redirect unauthenticated users to /login when auth enforcement is enabled
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { evaluateAuthMiddleware } from './lib/auth-session';

export function middleware(request: NextRequest): NextResponse {
  const enforceAuth = process.env['NEXUS_ENFORCE_WEB_AUTH'] === 'true';
  const decision = evaluateAuthMiddleware({
    pathname: request.nextUrl.pathname,
    cookieHeader: request.headers.get('cookie'),
    enforceAuth,
  });

  if (decision.allow) {
    return NextResponse.next();
  }

  const targetUrl = new URL(decision.redirectTo, request.url);
  return NextResponse.redirect(targetUrl);
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/agents/:path*',
    '/executions/:path*',
    '/approvals/:path*',
    '/evaluations/:path*',
    '/settings/:path*',
    '/failure-lab/:path*',
    '/security/:path*',
    '/releases/:path*',
    '/costs/:path*',
    '/dlq/:path*',
    '/traces/:path*',
  ],
};
