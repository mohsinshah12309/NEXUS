/**
 * @nexus/api - Authentication Constants
 * Phase 10: Authentication & JWT Module
 */

export const BCRYPT_SALT_ROUNDS = 12;
export const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 15 * 60;
export const REFRESH_TOKEN_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;
export const AUTH_RATE_LIMIT_MAX_REQUESTS = 5;
export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const ROLES_METADATA_KEY = 'nexus:roles';
