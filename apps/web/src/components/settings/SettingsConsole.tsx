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
    return 'Webhook URL must be a valid URL (e.g. http://localhost:5678/webhook/nexus-incident-intake).';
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
  n8nWebhookUrl = 'http://localhost:5678/webhook/nexus-incident-intake',
  enforceHttpOnlyCookies = true,
  monthlyBudgetLimitUsd = 100,
}: SettingsConsoleProps): JSX.Element {
  const [webhookUrl, setWebhookUrl] = useState(n8nWebhookUrl);
  const [budgetCap, setBudgetCap] = useState(String(monthlyBudgetLimitUsd));
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [webhookInvalid, setWebhookInvalid] = useState(false);
  const [budgetInvalid, setBudgetInvalid] = useState(false);
  const [apiHealthLabel, setApiHealthLabel] = useState<string>('Checking API health...');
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
          setApiHealthLabel(`API proxy responded HTTP ${res.status}`);
          return;
        }
        const body = (await res.json()) as { readonly status?: string };
        setApiHealthLabel(
          body.status === 'ok' ? 'Connected (API & Dependencies Healthy)' : 'API Degraded'
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setApiHealthLabel('API offline — local workspace validation active');
        }
      });

    return (): void => {
      controller.abort();
    };
  }, []);

  return (
    <section aria-label="Organization Settings Console" style={{ display: 'grid', gap: '1.25rem' }}>
      <header>
        <h1>Workspace Settings — {organizationName}</h1>
        <p className="nx-muted">
          Configure authentication cookies, n8n workflow webhook endpoints, and monthly organization
          budget limits.
        </p>
      </header>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(17rem, 1fr))',
          gap: '1rem',
        }}
      >
        <NexusCard title="Authentication & Cookie Security Policy">
          <p>
            JWT transport:{' '}
            <NexusBadge variant={enforceHttpOnlyCookies ? 'success' : 'warning'}>
              {enforceHttpOnlyCookies ? 'httpOnly + SameSite=Lax Enforced' : 'Header Bearer Only'}
            </NexusBadge>
          </p>
          <p className="nx-muted" style={{ fontSize: '0.84rem' }}>
            Access and refresh tokens remain unreadable to client JavaScript and travel
            automatically on same-origin <code>/api/v1</code> requests.
          </p>
        </NexusCard>

        <NexusCard title="Control-Plane Diagnostics">
          <p>
            Backend proxy:{' '}
            <NexusBadge variant={apiHealthLabel.startsWith('Connected') ? 'success' : 'info'}>
              {apiHealthLabel}
            </NexusBadge>
          </p>
          <p className="nx-muted" style={{ fontSize: '0.84rem' }}>
            Upstream rewrite targets <code>/api/v1/*</code> and <code>/health</code> with
            <code>X-Request-Id</code> propagation.
          </p>
        </NexusCard>
      </div>

      <NexusCard
        title="AI Providers &amp; Free API Keys"
        subtitle="Zero-cost local-first routing with automatic cloud fallback"
        maskReveal
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(15rem, 1fr))',
            gap: '0.85rem',
          }}
        >
          <div>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              Ollama <NexusBadge variant="success">Active Local</NexusBadge>
            </p>
            <p className="nx-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Runs locally via <code>OLLAMA_BASE_URL</code> ($0/month, no external key needed).
            </p>
          </div>
          <div>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              OpenRouter (:free) <NexusBadge variant="info">Fallback Ready</NexusBadge>
            </p>
            <p className="nx-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Free-tier cloud models via <code>OPENROUTER_API_KEY</code> and{' '}
              <code>LLM_FALLBACK_PROVIDERS</code>.
            </p>
          </div>
          <div>
            <p style={{ margin: '0 0 0.25rem', fontWeight: 600 }}>
              OpenAICompatibleLLMProvider <NexusBadge variant="neutral">Custom / Groq</NexusBadge>
            </p>
            <p className="nx-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Connect <code>OPENAICOMPATIBLE_BASE_URL</code> or free-tier <code>GROQ_API_KEY</code>.
            </p>
          </div>
        </div>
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
