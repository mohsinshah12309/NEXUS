'use client';

/**
 * @nexus/web - Settings Console (/settings)
 * Phase 49: Organization Auth Policy, n8n Automation Webhooks & Budget Settings
 */

import { useState } from 'react';

import { readTargetValue } from '../ui/form-helpers';
import { NexusBadge, NexusButton, NexusCard } from '../ui/primitives';

export interface SettingsConsoleProps {
  readonly organizationName: string;
  readonly n8nWebhookUrl?: string | undefined;
  readonly enforceHttpOnlyCookies?: boolean | undefined;
  readonly monthlyBudgetLimitUsd?: number | undefined;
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

  return (
    <section aria-label="Organization Settings Console" style={{ display: 'grid', gap: '1.25rem' }}>
      <header>
        <h1>Workspace Settings — {organizationName}</h1>
        <p style={{ color: '#94a3b8' }}>
          Configure authentication cookies, n8n workflow webhook endpoints, and monthly organization
          budget limits.
        </p>
      </header>

      <NexusCard title="Authentication & Cookie Security Policy">
        <p>
          JWT transport:{' '}
          <NexusBadge variant={enforceHttpOnlyCookies ? 'success' : 'warning'}>
            {enforceHttpOnlyCookies ? 'httpOnly + SameSite=Lax Enforced' : 'Header Bearer Only'}
          </NexusBadge>
        </p>
      </NexusCard>

      <NexusCard title="Automation & Budget Configuration">
        <form
          onSubmit={(event): void => {
            event.preventDefault();
            setSavedNotice(`Settings validated (n8n webhook ${webhookUrl}, cap $${budgetCap}).`);
          }}
          style={{ display: 'grid', gap: '1rem', maxInlineSize: '36rem' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label htmlFor="settings-n8n-webhook">n8n Incident Webhook URL</label>
            <input
              id="settings-n8n-webhook"
              name="n8nWebhookUrl"
              type="url"
              value={webhookUrl}
              onChange={(e): void => {
                setWebhookUrl(readTargetValue(e.currentTarget));
                setSavedNotice(null);
              }}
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

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <label htmlFor="settings-monthly-budget">Default Monthly Budget Cap (USD)</label>
            <input
              id="settings-monthly-budget"
              name="monthlyBudgetLimitUsd"
              type="text"
              inputMode="decimal"
              value={budgetCap}
              onChange={(e): void => {
                setBudgetCap(readTargetValue(e.currentTarget));
                setSavedNotice(null);
              }}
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

          {savedNotice !== null ? (
            <div
              role="status"
              aria-live="polite"
              style={{ color: '#6ee7b7', fontSize: '0.875rem' }}
            >
              {savedNotice}
            </div>
          ) : null}

          <div>
            <NexusButton type="submit" variant="primary">
              Save Workspace Settings
            </NexusButton>
          </div>
        </form>
      </NexusCard>
    </section>
  );
}
