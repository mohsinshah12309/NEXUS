/**
 * @nexus/web - httpOnly JWT Cookie Session & Route Protection Helpers
 * Phase 49: Frontend Next.js Initialization
 */

export const NEXUS_OIDC_COOKIE = '__Host-nexus_oidc';

export const NEXUS_ACCESS_COOKIE = 'nexus_access_token';
export const NEXUS_REFRESH_COOKIE = 'nexus_refresh_token';

export const PUBLIC_WEB_ROUTES: readonly string[] = ['/login', '/health', '/_next', '/favicon.ico'];

export const PROTECTED_WEB_PREFIXES: readonly string[] = [
  '/dashboard',
  '/agents',
  '/executions',
  '/approvals',
  '/evaluations',
  '/settings',
  '/failure-lab',
  '/security',
  '/releases',
  '/costs',
  '/dlq',
  '/traces',
];

export interface AuthSessionCookies {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly maxAgeSeconds?: number | undefined;
  readonly secure?: boolean | undefined;
}

export function isPublicWebRoute(pathname: string): boolean {
  return PUBLIC_WEB_ROUTES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function isProtectedWebRoute(pathname: string): boolean {
  if (isPublicWebRoute(pathname)) return false;
  return PROTECTED_WEB_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function extractCookieValue(
  cookieHeader: string | null | undefined,
  name: string
): string | null {
  if (cookieHeader === null || cookieHeader === undefined || cookieHeader.trim().length === 0) {
    return null;
  }
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (key === name) {
      const value = trimmed.slice(eqIndex + 1).trim();
      return value.length > 0 ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function hasJwtStructure(token: string | null): boolean {
  if (token === null) return false;
  const segments = token.split('.');
  return segments.length === 3 && segments.every((segment) => segment.length > 0);
}

export function evaluateAuthMiddleware(params: {
  readonly pathname: string;
  readonly cookieHeader?: string | null | undefined;
  readonly enforceAuth?: boolean | undefined;
}): { readonly allow: true } | { readonly allow: false; readonly redirectTo: string } {
  const { pathname, cookieHeader, enforceAuth = true } = params;
  if (!enforceAuth || !isProtectedWebRoute(pathname)) {
    return { allow: true };
  }

  const token = extractCookieValue(cookieHeader, NEXUS_ACCESS_COOKIE);
  const oidc = extractCookieValue(cookieHeader, NEXUS_OIDC_COOKIE);
  // This is a navigation hint only. The API validates the stored session and membership.
  if (hasJwtStructure(token) || (oidc !== null && /^[A-Za-z0-9_-]{43}$/.test(oidc))) {
    return { allow: true };
  }

  const encodedTarget = encodeURIComponent(pathname);
  return {
    allow: false,
    redirectTo: `/login?redirect=${encodedTarget}`,
  };
}

export function serializeHttpOnlySessionCookies(params: AuthSessionCookies): readonly string[] {
  const maxAge = params.maxAgeSeconds ?? 900;
  const secureFlag = params.secure === true ? '; Secure' : '';
  return [
    `${NEXUS_ACCESS_COOKIE}=${encodeURIComponent(params.accessToken)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secureFlag}`,
    `${NEXUS_REFRESH_COOKIE}=${encodeURIComponent(params.refreshToken)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}${secureFlag}`,
  ];
}
