'use client';

/**
 * @nexus/web - Accessible Login Form
 * Phase 49: httpOnly JWT cookie sign-in following Modern Web Guidance (forms & autofill)
 */

import { useState } from 'react';

import { isTargetFormValid } from '../ui/form-helpers';
import { NexusButton, NexusCard } from '../ui/primitives';

export interface LoginFormProps {
  readonly redirectTo?: string | undefined;
  readonly apiBaseUrl?: string | undefined;
}

export function LoginForm({
  redirectTo = '/dashboard',
  apiBaseUrl = '/api/v1',
}: LoginFormProps): JSX.Element {
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  return (
    <NexusCard
      title="Sign in to NEXUS Operations"
      subtitle="Authenticated JWT sessions are stored in httpOnly cookies."
    >
      <form
        method="POST"
        action={`${apiBaseUrl}/auth/login?redirect=${encodeURIComponent(redirectTo)}`}
        aria-label="NEXUS Sign In Form"
        onSubmit={(event): void => {
          if (!isTargetFormValid(event.currentTarget)) {
            event.preventDefault();
            setErrorMessage('Enter a valid work email and password (minimum 8 characters).');
            return;
          }
          setErrorMessage(null);
          setSubmitting(true);
        }}
        style={{ display: 'grid', gap: '1rem', maxInlineSize: '26rem' }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
          <label htmlFor="nexus-login-email">
            Work email <span aria-hidden="true">*</span>
          </label>
          <input
            id="nexus-login-email"
            name="email"
            type="email"
            required
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            aria-invalid={errorMessage !== null ? true : undefined}
            style={{
              minBlockSize: '44px',
              padding: '0.5rem 0.75rem',
              borderRadius: '0.5rem',
              border: '1px solid rgba(148, 163, 184, 0.4)',
              background: '#0b1020',
              color: '#f8fafc',
            }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label htmlFor="nexus-login-password">
              Password <span aria-hidden="true">*</span>
            </label>
            <button
              type="button"
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={(): void => {
                setShowPassword((prev) => !prev);
              }}
              style={{
                minBlockSize: '36px',
                padding: '0.25rem 0.6rem',
                borderRadius: '0.375rem',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                background: 'transparent',
                color: '#cbd5e1',
                fontSize: '0.8rem',
              }}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          <input
            id="nexus-login-password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            minLength={8}
            autoComplete="current-password"
            enterKeyHint="done"
            aria-describedby="nexus-login-pw-hint"
            aria-invalid={errorMessage !== null ? true : undefined}
            style={{
              minBlockSize: '44px',
              padding: '0.5rem 0.75rem',
              borderRadius: '0.5rem',
              border: '1px solid rgba(148, 163, 184, 0.4)',
              background: '#0b1020',
              color: '#f8fafc',
            }}
          />
          <span id="nexus-login-pw-hint" style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
            Minimum 8 characters. Protected routes redirect here automatically without a session.
          </span>
        </div>

        {errorMessage !== null ? (
          <div role="alert" aria-live="polite" style={{ color: '#fda4af', fontSize: '0.875rem' }}>
            {errorMessage}
          </div>
        ) : null}

        <NexusButton type="submit" variant="primary" disabled={submitting}>
          {submitting ? 'Signing in...' : 'Sign in'}
        </NexusButton>
      </form>
    </NexusCard>
  );
}
