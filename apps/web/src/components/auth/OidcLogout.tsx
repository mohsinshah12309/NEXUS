'use client';

import { useEffect, useState } from 'react';

export function OidcLogout(): JSX.Element | null {
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/v1/auth/oidc/status', { signal: controller.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as unknown) : undefined))
      .then((body) => {
        if (typeof body === 'object' && body !== null && 'enabled' in body)
          setEnabled(body.enabled === true);
      })
      .catch(() => undefined);
    return (): void => controller.abort();
  }, []);
  if (!enabled) return null;
  return (
    <div>
      <button
        type="button"
        className="nx-btn"
        onClick={(): void => {
          setError(false);
          void fetch('/api/v1/auth/oidc/logout', { method: 'POST', credentials: 'include' })
            .then((response) => {
              if (!response.ok) throw new Error('Logout failed');
              const browser = globalThis as unknown as { location: { assign(url: string): void } };
              browser.location.assign('/login');
            })
            .catch(() => setError(true));
        }}
      >
        Sign out of SSO
      </button>
      {error ? <span role="alert">Sign-out failed. Please retry.</span> : null}
    </div>
  );
}
