/**
 * @nexus/api - Authentication Controller
 * Phase 10: /auth/register, /auth/login, /auth/refresh, /auth/logout, /auth/me
 */

import {
  Body,
  Query,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';

import {
  type AuthTokenResponseDTO,
  type AuthUserResponseDTO,
  LoginRequest,
  type LoginRequestDTO,
  LogoutRequest,
  type LogoutRequestDTO,
  type LogoutResponseDTO,
  RefreshTokenRequest,
  type RefreshTokenRequestDTO,
  RegisterRequest,
  type RegisterRequestDTO,
} from '@nexus/contracts';
import type { AuthenticatedUser } from '@nexus/shared';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { SessionDashboard } from '../../session-dashboard';

import { AUTH_RATE_LIMIT_MAX_REQUESTS, AUTH_RATE_LIMIT_WINDOW_MS } from './auth.constants';
import { AuthService } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@ApiTags('auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly modules: ModuleRef
  ) {}
  // The dashboard provider lives in the application module to avoid importing the
  // incident and permission modules back into AuthModule.
  private dashboard(enabled?: string): SessionDashboard | undefined {
    return enabled === '1' ? this.modules.get(SessionDashboard, { strict: false }) : undefined;
  }

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({
    default: { limit: AUTH_RATE_LIMIT_MAX_REQUESTS, ttl: AUTH_RATE_LIMIT_WINDOW_MS },
  })
  @ApiOperation({ summary: 'Register a new user account and issue JWT tokens' })
  async register(
    @Body(new ZodValidationPipe(RegisterRequest)) body: RegisterRequestDTO,
    @Query('dashboard') dashboard?: string
  ): Promise<AuthTokenResponseDTO> {
    return this.authService.register(body, this.dashboard(dashboard));
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({
    default: { limit: AUTH_RATE_LIMIT_MAX_REQUESTS, ttl: AUTH_RATE_LIMIT_WINDOW_MS },
  })
  @ApiOperation({ summary: 'Authenticate with email and password to receive JWT tokens' })
  async login(
    @Body(new ZodValidationPipe(LoginRequest)) body: LoginRequestDTO,
    @Query('dashboard') dashboard?: string
  ): Promise<AuthTokenResponseDTO> {
    return this.authService.login(body, this.dashboard(dashboard));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({
    default: { limit: AUTH_RATE_LIMIT_MAX_REQUESTS, ttl: AUTH_RATE_LIMIT_WINDOW_MS },
  })
  @ApiOperation({ summary: 'Rotate refresh token and issue a fresh JWT token pair' })
  async refresh(
    @Body(new ZodValidationPipe(RefreshTokenRequest)) body: RefreshTokenRequestDTO
  ): Promise<AuthTokenResponseDTO> {
    return this.authService.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Throttle({
    default: { limit: AUTH_RATE_LIMIT_MAX_REQUESTS, ttl: AUTH_RATE_LIMIT_WINDOW_MS },
  })
  @ApiOperation({ summary: 'Revoke current session refresh token(s)' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(LogoutRequest)) body: LogoutRequestDTO
  ): Promise<LogoutResponseDTO> {
    return this.authService.logout(user.userId, body.refreshToken);
  }

  @Get('me')
  @SkipThrottle()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get profile of the currently authenticated user' })
  async me(@CurrentUser() user: AuthenticatedUser): Promise<AuthUserResponseDTO> {
    return this.authService.getMe(user.userId);
  }
}
