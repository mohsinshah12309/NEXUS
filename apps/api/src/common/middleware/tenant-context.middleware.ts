/**
 * @nexus/api - Tenant Context Middleware
 * Phase 11: Extracts organizationId from verified JWT Bearer claim or X-Org-Id header
 */

import crypto from 'node:crypto';

export const ORG_ID_HEADER = 'x-org-id';

export interface TenantContext {
  readonly organizationId?: string | undefined;
  readonly source?: 'header' | 'jwt' | undefined;
  readonly headerOrgId?: string | undefined;
  readonly jwtOrgId?: string | undefined;
}

export interface RequestWithTenantContext {
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  organizationId?: string;
  tenantContext?: TenantContext;
}

function getHeaderSingleValue(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
  name: string,
  maxLength = 4096
): string | undefined {
  const raw = headers[name];
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'string') {
    return undefined;
  }

  const trimmed = candidate.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : undefined;
}

function extractVerifiedJwtOrgId(authorizationHeader: string | undefined): string | undefined {
  if (authorizationHeader === undefined) {
    return undefined;
  }

  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const token = bearerMatch?.[1]?.trim();
  if (token === undefined || token.length === 0) {
    return undefined;
  }

  const segments = token.split('.');
  if (segments.length !== 3) {
    return undefined;
  }

  const encodedHeader = segments[0];
  const encodedPayload = segments[1];
  const encodedSignature = segments[2];
  if (
    encodedHeader === undefined ||
    encodedPayload === undefined ||
    encodedSignature === undefined
  ) {
    return undefined;
  }

  const secret = process.env['JWT_SECRET']?.trim() ?? '';
  if (secret.length > 0) {
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest('base64url');

    const actualBuf = Buffer.from(encodedSignature);
    const expectedBuf = Buffer.from(expectedSignature);
    if (
      actualBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(actualBuf, expectedBuf)
    ) {
      return undefined;
    }
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
      readonly orgId?: unknown;
      readonly exp?: unknown;
    };

    if (typeof parsed.exp === 'number' && parsed.exp * 1000 <= Date.now()) {
      return undefined;
    }

    return typeof parsed.orgId === 'string' && parsed.orgId.trim().length > 0
      ? parsed.orgId.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Resolve organizationId context from X-Org-Id header or Bearer JWT payload.
 */
export function resolveTenantContext(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>
): TenantContext {
  const headerOrgId = getHeaderSingleValue(headers, ORG_ID_HEADER, 128);
  const jwtOrgId = extractVerifiedJwtOrgId(getHeaderSingleValue(headers, 'authorization', 4096));
  const organizationId = headerOrgId ?? jwtOrgId;
  const source = headerOrgId !== undefined ? 'header' : jwtOrgId !== undefined ? 'jwt' : undefined;

  return {
    organizationId,
    source,
    headerOrgId,
    jwtOrgId,
  };
}

/**
 * Express/NestJS middleware assigning request.organizationId and request.tenantContext.
 */
export function tenantContextMiddleware(
  req: RequestWithTenantContext,
  _res: unknown,
  next: () => void
): void {
  const context = resolveTenantContext(req.headers);
  req.tenantContext = context;
  if (context.organizationId !== undefined) {
    req.organizationId = context.organizationId;
  }
  next();
}
