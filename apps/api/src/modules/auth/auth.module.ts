/**
 * @nexus/api - Authentication & JWT Module
 * Phase 10: Provides JWT auth, Argon2id hashing, refresh token rotation, and rate-limited endpoints
 */

import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';

import { DatabaseModule } from '../../database/database.module';
import { DatabaseService } from '../../database/database.service';

import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService, PostgresApiKeysStore } from './api-keys.service';
import { AUTH_RATE_LIMIT_MAX_REQUESTS, AUTH_RATE_LIMIT_WINDOW_MS } from './auth.constants';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthStore } from './auth.store';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { OidcBrowserService, oidcConfiguration } from './oidc-browser.service';
import { OidcCodeClient, PostgresOidcStateStore } from './oidc-code.client';
import { PostgresOidcSessionStore } from './oidc-session.store';
import { OidcController } from './oidc.controller';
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
  controllers: [AuthController, OidcController, ApiKeysController],
  providers: [
    PostgresAuthStore,
    {
      provide: AuthStore,
      useExisting: PostgresAuthStore,
    },
    {
      provide: OidcBrowserService,
      inject: [DatabaseService, AuthStore],
      useFactory: (database: DatabaseService, users: AuthStore): OidcBrowserService => {
        const config = oidcConfiguration(process.env);
        const executor = {
          query: <T extends Record<string, unknown>>(
            sql: string,
            values?: unknown[]
          ): Promise<{ rows: T[] }> => database.getClient().pool.query<T>(sql, values),
        };
        const client =
          config === undefined
            ? undefined
            : new OidcCodeClient(config, new PostgresOidcStateStore(executor));
        return new OidcBrowserService(
          client,
          new PostgresOidcSessionStore(executor),
          users,
          config
        );
      },
    },
    {
      provide: ApiKeysService,
      inject: [DatabaseService, AuthStore],
      useFactory: (database: DatabaseService, users: AuthStore): ApiKeysService =>
        new ApiKeysService(
          new PostgresApiKeysStore({
            query: <T extends Record<string, unknown>>(
              sql: string,
              values?: unknown[]
            ): Promise<{ rows: T[] }> => database.getClient().pool.query<T>(sql, values),
          }),
          users
        ),
    },
    AuthService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [OidcBrowserService, AuthService, AuthStore, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
