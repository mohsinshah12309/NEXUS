import {
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
interface Request {
  headers: { cookie?: string; origin?: string };
}
interface Response {
  setHeader(name: string, value: string | string[]): void;
  redirect(status: number, url: string): void;
  status(code: number): Response;
  json(body: unknown): void;
}

import {
  OidcBrowserService,
  OIDC_BINDING_COOKIE,
  OIDC_SESSION_COOKIE,
  OIDC_SESSION_SECONDS,
  oidcCookie,
  oidcCookieValue,
} from './oidc-browser.service';

@Controller('auth/oidc')
@UseGuards(ThrottlerGuard)
export class OidcController {
  constructor(@Inject(OidcBrowserService) private readonly oidc: OidcBrowserService) {}
  @Get('status')
  @SkipThrottle()
  status(): { enabled: boolean } {
    return { enabled: this.oidc.enabled() };
  }
  @Get('login')
  async login(@Res() response: Response): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const login = await this.oidc.begin();
    response.setHeader('Set-Cookie', oidcCookie(OIDC_BINDING_COOKIE, login.browserBinding, 300));
    response.redirect(302, login.authorizationUrl);
  }
  @Get('callback')
  async callback(
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Set-Cookie', oidcCookie(OIDC_BINDING_COOKIE, '', 0));
    const binding = oidcCookieValue(request.headers.cookie, OIDC_BINDING_COOKIE);
    if (
      typeof query['state'] !== 'string' ||
      typeof query['code'] !== 'string' ||
      binding === undefined ||
      query['error'] !== undefined ||
      (query['iss'] !== undefined && typeof query['iss'] !== 'string')
    )
      throw new UnauthorizedException('OIDC authentication failed');
    const token = await this.oidc.finish({
      state: query['state'],
      code: query['code'],
      browserBinding: binding,
      ...(typeof query['iss'] === 'string' ? { issuer: query['iss'] } : {}),
    });
    response.setHeader('Set-Cookie', [
      oidcCookie(OIDC_BINDING_COOKIE, '', 0),
      oidcCookie(OIDC_SESSION_COOKIE, token, OIDC_SESSION_SECONDS),
    ]);
    response.redirect(303, '/dashboard');
  }
  @Post('logout')
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    await this.oidc.logout(
      oidcCookieValue(request.headers.cookie, OIDC_SESSION_COOKIE),
      request.headers.origin
    );
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Set-Cookie', oidcCookie(OIDC_SESSION_COOKIE, '', 0));
    response.status(200).json({ status: 'ok' });
  }
}
