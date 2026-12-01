/**
 * @nexus/api - Authentication & JWT Module
 * Phase 10: Provides JWT auth, bcrypt hashing, refresh token rotation, and rate-limited endpoints
 */

import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';

import { DatabaseModule } from '../../database/database.module';

import { AUTH_RATE_LIMIT_MAX_REQUESTS, AUTH_RATE_LIMIT_WINDOW_MS } from './auth.constants';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthStore } from './auth.store';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { PostgresAuthStore } from './postgres-auth.store';

@Module({
  imports: [
    DatabaseModule,
    JwtModule.register({}),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        limit: AUTH_RATE_LIMIT_MAX_REQUESTS,
        ttl: AUTH_RATE_LIMIT_WINDOW_MS,
      },
    ]),
  ],
  controllers: [AuthController],
  providers: [
    PostgresAuthStore,
    {
      provide: AuthStore,
      useExisting: PostgresAuthStore,
    },
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [AuthService, AuthStore, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
