'use client';

/**
 * @nexus/web - Settings Console (/settings)
 * Phase 49: Organization Auth Policy, n8n Automation Webhooks & Budget Settings
 */

import { useEffect, useRef, useState } from 'react';

import { readTargetValue } from '../ui/form-helpers';
import { NexusBadge, NexusButton, NexusCard } from '../ui/primitives';

export interface SettingsConsoleProps {
  readonly organizationName: string;
  readonly n8nWebhookUrl?: string | undefined;
  readonly enforceHttpOnlyCookies?: boolean | undefined;
  readonly monthlyBudgetLimitUsd?: number | undefined;
}

const STORAGE_KEY = 'nexus.workspace.settings.v1';

interface PersistedWorkspaceSettings {
  readonly n8nWebhookUrl?: string;
  readonly monthlyBudgetLimitUsd?: string;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getBrowserStorage(): StorageLike | null {
  const g = globalThis as unknown as { readonly localStorage?: StorageLike | undefined };
  return g.localStorage ?? null;
}

export function validateWebhookUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return 'Enter an n8n incident webhook URL.';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'Webhook URL must be http:// or https://.';
    }
    return null;
  } catch {
    return 'Enter a valid URL for your webhook.';
  }
}

export function validateBudgetCap(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return 'Enter a monthly budget cap in USD.';
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 1_000_000) {
    return 'Monthly budget cap must be a positive number up to 1,000,000 USD.';
  }
  return null;
}

export function SettingsConsole({
  organizationName,
  n8nWebhookUrl = '',

  monthlyBudgetLimitUsd = 100,
}: SettingsConsoleProps): JSX.Element {
  const [webhookUrl, setWebhookUrl] = useState(n8nWebhookUrl);
  const [budgetCap, setBudgetCap] = useState(String(monthlyBudgetLimitUsd));
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [webhookInvalid, setWebhookInvalid] = useState(false);
  const [budgetInvalid, setBudgetInvalid] = useState(false);
  const [apiHealthLabel, setApiHealthLabel] = useState<string>('Checking connection…');
  const [saveState, setSaveState] = useState<'idle' | 'working' | 'confirmed'>('idle');
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return (): void => {
      if (confirmTimerRef.current !== null) {
        clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    try {
      const storage = getBrowserStorage();
      if (storage !== null) {
        const raw = storage.getItem(STORAGE_KEY);
        if (raw !== null) {
          const parsed = JSON.parse(raw) as PersistedWorkspaceSettings;
          if (typeof parsed.n8nWebhookUrl === 'string' && parsed.n8nWebhookUrl.length > 0) {
            setWebhookUrl(parsed.n8nWebhookUrl);
          }
          if (
            typeof parsed.monthlyBudgetLimitUsd === 'string' &&
            parsed.monthlyBudgetLimitUsd.length > 0
          ) {
            setBudgetCap(parsed.monthlyBudgetLimitUsd);
          }
        }
      }
    } catch {
      // Ignore malformed browser storage
    }

    const controller = new AbortController();
    void fetch('/health', { signal: controller.signal, credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) {
          setApiHealthLabel(`Service unavailable`);
          return;
        }
        const body = (await res.json()) as { readonly status?: string };
        setApiHealthLabel(body.status === 'ok' ? 'Connected' : 'Some services are unavailable');
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setApiHealthLabel('Offline');
        }
      });

    return (): void => {
      controller.abort();
    };
  }, []);

  return (
    <section aria-label="Organization Settings Console" style={{ display: 'grid', gap: '1.25rem' }}>
      <header>
        <h1>Settings</h1>
        {!organizationName.startsWith('NEXUS ') && <small>{organizationName}</small>}
        <p className="nx-muted">Review connectivity, notifications and spending limits.</p>
      </header>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(17rem, 1fr))',
          gap: '1rem',
        }}
      >
        <NexusCard title="Account access">
          <p>Sign out when you finish using a shared computer.</p>
        </NexusCard>

        <NexusCard title="Service availability">
          <p>
            Connection:{' '}
            <NexusBadge variant={apiHealthLabel.startsWith('Connected') ? 'success' : 'info'}>
              {apiHealthLabel}
            </NexusBadge>
          </p>
          <p className="nx-muted" style={{ fontSize: '0.84rem' }}>
            If a connection fails, refresh the page and try again.
          </p>
        </NexusCard>
      </div>

      <NexusCard
        title="AI providers"
        subtitle="Provider access is managed by your workspace administrator."
      >
        <p>Ollama runs models locally. OpenRouter and Groq provide access to hosted models.</p>
      </NexusCard>

      <NexusCard
        title="Automation & Budget Configuration"
        subtitle="Connect n8n workflows and set your organization spend guardrails"
        maskReveal
      >
        <form
          noValidate
          onSubmit={(event): void => {
            event.preventDefault();
            if (confirmTimerRef.current !== null) {
              clearTimeout(confirmTimerRef.current);
              confirmTimerRef.current = null;
            }
            const urlErr = validateWebhookUrl(webhookUrl);
            const capErr = validateBudgetCap(budgetCap);
            setWebhookInvalid(urlErr !== null);
            setBudgetInvalid(capErr !== null);

            if (urlErr !== null || capErr !== null) {
              setSaveState('idle');
              setSavedNotice(null);
              setValidationError(urlErr ?? capErr);
              return;
            }

            const normalizedCap = Number(budgetCap.trim()).toFixed(2);
            const normalizedUrl = webhookUrl.trim();
            setValidationError(null);
            setBudgetCap(normalizedCap);
            setWebhookUrl(normalizedUrl);

            try {
              const storage = getBrowserStorage();
              if (storage !== null) {
                storage.setItem(
                  STORAGE_KEY,
                  JSON.stringify({
                    n8nWebhookUrl: normalizedUrl,
                    monthlyBudgetLimitUsd: normalizedCap,
                  } satisfies PersistedWorkspaceSettings)
                );
              }
            } catch {
              // Non-fatal if storage is blocked
            }

            setSaveState('confirmed');
            setSavedNotice(
              `Settings validated (n8n webhook ${normalizedUrl}, cap $${normalizedCap}).`
            );
            confirmTimerRef.current = setTimeout(() => {
              setSaveState('idle');
              confirmTimerRef.current = null;
            }, 1800);
          }}
          style={{ display: 'grid', gap: '1rem', maxInlineSize: '38rem' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            <label htmlFor="settings-n8n-webhook">n8n Incident Webhook URL</label>
            <input
              id="settings-n8n-webhook"
              name="n8nWebhookUrl"
              type="url"
              required
              aria-invalid={webhookInvalid ? true : undefined}
              value={webhookUrl}
              onChange={(e): void => {
                setWebhookUrl(readTargetValue(e.currentTarget));
                setWebhookInvalid(false);
                setValidationError(null);
                setSavedNotice(null);
                setSaveState('idle');
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            <label htmlFor="settings-monthly-budget">Default Monthly Budget Cap (USD)</label>
            <input
              id="settings-monthly-budget"
              name="monthlyBudgetLimitUsd"
              type="text"
              inputMode="decimal"
              required
              aria-invalid={budgetInvalid ? true : undefined}
              value={budgetCap}
              onChange={(e): void => {
                setBudgetCap(readTargetValue(e.currentTarget));
                setBudgetInvalid(false);
                setValidationError(null);
                setSavedNotice(null);
                setSaveState('idle');
              }}
            />
          </div>

          {validationError !== null ? (
            <div role="alert" aria-live="polite">
              {validationError}
            </div>
          ) : null}

          {savedNotice !== null ? (
            <div role="status" aria-live="polite">
              {savedNotice}
            </div>
          ) : null}

          <div>
            <NexusButton
              type="submit"
              variant="primary"
              confirmState={saveState}
              confirmLabel="Saved & Verified"
              frequency="low"
            >
              Save Workspace Settings
            </NexusButton>
          </div>
        </form>
      </NexusCard>
    </section>
  );
}
