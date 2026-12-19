'use client';

/**
 * @nexus/web - Accessible Login Form
 * Phase 49: httpOnly JWT cookie sign-in following Modern Web Guidance (forms & autofill)
 */

import { useEffect, useState } from 'react';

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
  const [oidcEnabled, setOidcEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${apiBaseUrl}/auth/oidc/status`, { signal: controller.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as unknown) : undefined))
      .then((body) => {
        if (typeof body === 'object' && body !== null && 'enabled' in body)
          setOidcEnabled(body.enabled === true);
      })
      .catch(() => undefined);
    return (): void => controller.abort();
  }, [apiBaseUrl]);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  return (
    <NexusCard
      title={mode === 'signup' ? 'Create NEXUS Operations Account' : 'Sign in to NEXUS Operations'}
      subtitle={
        mode === 'signup'
          ? 'Create a workspace account with email and password.'
          : 'Enter your workspace email and password.'
      }
    >
      {oidcEnabled ? (
        <a className="nx-btn" href={`${apiBaseUrl}/auth/oidc/login`}>
          Sign in with SSO
        </a>
      ) : null}
      <form
        method="POST"
        action={`${apiBaseUrl}/auth/${mode === 'signup' ? 'register' : 'login'}?redirect=${encodeURIComponent(redirectTo)}`}
        aria-label={mode === 'signup' ? 'NEXUS Sign Up Form' : 'NEXUS Sign In Form'}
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
        {mode === 'signup' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            <label htmlFor="nexus-login-org">Workspace name (optional)</label>
            <input
              id="nexus-login-org"
              name="organizationName"
              type="text"
              minLength={2}
              maxLength={100}
              autoComplete="organization"
              enterKeyHint="next"
              className="nx-input"
            />
          </div>
        ) : null}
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
            className="nx-input"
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
              className="nx-btn"
              style={{
                minBlockSize: '36px',
                padding: '0.25rem 0.65rem',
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
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            enterKeyHint="done"
            aria-describedby="nexus-login-pw-hint"
            aria-invalid={errorMessage !== null ? true : undefined}
            className="nx-input"
          />
          <span id="nexus-login-pw-hint" className="nx-muted" style={{ fontSize: '0.8rem' }}>
            Minimum 8 characters. Protected routes redirect here automatically without a session.
          </span>
        </div>

        {errorMessage !== null ? (
          <div role="alert" aria-live="polite">
            {errorMessage}
          </div>
        ) : null}

        <NexusButton type="submit" variant="primary" disabled={submitting}>
          {submitting
            ? mode === 'signup'
              ? 'Creating account...'
              : 'Signing in...'
            : mode === 'signup'
              ? 'Create account'
              : 'Sign in'}
        </NexusButton>

        <NexusButton
          type="button"
          variant="secondary"
          disabled={submitting}
          onClick={(): void => {
            setMode((prev) => (prev === 'signin' ? 'signup' : 'signin'));
            setErrorMessage(null);
          }}
        >
          {mode === 'signin'
            ? 'New to NEXUS? Create an account'
            : 'Already have an account? Sign in'}
        </NexusButton>
      </form>
    </NexusCard>
  );
}
