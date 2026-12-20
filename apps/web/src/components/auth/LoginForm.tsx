'use client';

/**
 * @nexus/web - Accessible Login Form
 * Phase 49: dashboard session sign-in following Modern Web Guidance (forms & autofill)
 */

import { useEffect, useState } from 'react';

import { isTargetFormValid } from '../ui/form-helpers';
import { NexusButton, NexusCard } from '../ui/primitives';

import { offerDashboard } from './dashboard-handoff';

export interface LoginFormProps {
  readonly onSignedIn?: (token: string) => void;
  readonly apiBaseUrl?: string | undefined;
}

export function LoginForm({ onSignedIn, apiBaseUrl = '/api/v1' }: LoginFormProps): JSX.Element {
  const [oidcEnabled, setOidcEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    // Start the database health probe while the user fills out the form.
    void fetch('/health', { cache: 'no-store', signal: controller.signal }).catch(() => undefined);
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
  const [needsOrg, setNeedsOrg] = useState(false);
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
        aria-label={mode === 'signup' ? 'NEXUS Sign Up Form' : 'NEXUS Sign In Form'}
        onSubmit={(event): void => {
          event.preventDefault();
          if (submitting) return;
          if (!isTargetFormValid(event.currentTarget)) {
            setErrorMessage('Enter a valid work email and password (minimum 8 characters).');
            return;
          }
          setErrorMessage(null);
          setSubmitting(true);
          const form = (
            event.currentTarget as unknown as { elements: Record<string, { value: string }> }
          ).elements;
          const org = form['organizationName']?.value.trim();
          const payload = {
            email: form['email']?.value.trim(),
            password: form['password']?.value,
            ...(mode === 'signup' && org !== undefined && org.length > 0
              ? { organizationName: org }
              : {}),
            ...(mode === 'signin' && needsOrg
              ? { organizationId: form['organizationId']?.value.trim() }
              : {}),
          };
          void fetch(
            apiBaseUrl + '/auth/' + (mode === 'signup' ? 'register' : 'login') + '?dashboard=1',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              cache: 'no-store',
              redirect: 'error',
              signal: AbortSignal.timeout(90000),
            }
          )
            .then(async (response) => {
              const body = (await response.json().catch(() => null)) as {
                accessToken?: unknown;
                dashboard?: Parameters<typeof offerDashboard>[1];
                message?: unknown;
              } | null;
              if (
                response.ok &&
                typeof body?.accessToken === 'string' &&
                body.accessToken.length > 0
              ) {
                sessionStorage.setItem('nexus.dashboard', body.accessToken);
                offerDashboard(body.accessToken, body.dashboard);
                if (onSignedIn) onSignedIn(body.accessToken);
                else
                  (
                    globalThis as unknown as { location: { replace: (url: string) => void } }
                  ).location.replace('/dashboard');
                return;
              }
              if (
                response.status === 400 &&
                mode === 'signin' &&
                typeof body?.message === 'string' &&
                body.message.includes('organizationId')
              ) {
                setNeedsOrg(true);
                setErrorMessage('Enter your workspace ID to choose an account.');
                return;
              }
              setErrorMessage(
                response.status === 401
                  ? 'Check your email and password.'
                  : response.status === 409
                    ? 'Try signing in or choose another workspace name.'
                    : response.status === 429
                      ? 'Please wait before trying again.'
                      : response.status === 400
                        ? 'Check your account details.'
                        : 'The service is unavailable. Please try again shortly.'
              );
            })
            .catch(() => setErrorMessage('Check your connection and try again.'))
            .finally(() => setSubmitting(false));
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
          {needsOrg && mode === 'signin' && (
            <label>
              Workspace ID
              <input className="nx-input" name="organizationId" required autoComplete="off" />
            </label>
          )}
          <label htmlFor="nexus-login-email">
            Work email <span aria-hidden="true">*</span>
          </label>
          <input
            id="nexus-login-email"
            name="email"
            maxLength={255}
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
            maxLength={128}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            enterKeyHint="done"
            aria-describedby="nexus-login-pw-hint"
            aria-invalid={errorMessage !== null ? true : undefined}
            className="nx-input"
          />
          <span id="nexus-login-pw-hint" className="nx-muted" style={{ fontSize: '0.8rem' }}>
            Minimum 8 characters.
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
            setNeedsOrg(false);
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
