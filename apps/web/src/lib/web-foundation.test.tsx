import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import AgentsPage from '../app/agents/page';
import NotFound from '../app/not-found';
import SettingsPage from '../app/settings/page';
import { LoginForm } from '../components/auth/LoginForm';
import { LiveIncidents } from '../components/dashboard/LiveIncidents';
import { NexusNavShell } from '../components/layout/NexusNavShell';
import {
  SettingsConsole,
  validateBudgetCap,
  validateWebhookUrl,
} from '../components/settings/SettingsConsole';
import { NexusButton, NexusModalDialog, WorkflowDagCanvas } from '../components/ui/primitives';

import { NexusWebApiClient, type NexusWebApiError } from './api-client';
import {
  NEXUS_ACCESS_COOKIE,
  NEXUS_OIDC_COOKIE,
  evaluateAuthMiddleware,
  isProtectedWebRoute,
  serializeHttpOnlySessionCookies,
} from './auth-session';

describe('Phase 49 Next.js Frontend Foundation tests', () => {
  it('protects app routes with httpOnly JWT cookie evaluation and login redirects', () => {
    expect(isProtectedWebRoute('/dashboard')).toBe(true);
    expect(isProtectedWebRoute('/failure-lab')).toBe(true);
    expect(isProtectedWebRoute('/login')).toBe(false);

    const denied = evaluateAuthMiddleware({
      pathname: '/dashboard',
      cookieHeader: '',
      enforceAuth: true,
    });
    expect(denied).toEqual({
      allow: false,
      redirectTo: '/login?redirect=%2Fdashboard',
    });

    const allowed = evaluateAuthMiddleware({
      pathname: '/dashboard',
      cookieHeader: `${NEXUS_ACCESS_COOKIE}=header.payload.signature`,
      enforceAuth: true,
    });
    expect(allowed).toEqual({ allow: true });

    expect(
      evaluateAuthMiddleware({
        pathname: '/dashboard',
        cookieHeader: `${NEXUS_OIDC_COOKIE}=${'a'.repeat(43)}`,
      })
    ).toEqual({ allow: true });
    expect(
      evaluateAuthMiddleware({ pathname: '/dashboard', cookieHeader: `${NEXUS_OIDC_COOKIE}=bad` })
        .allow
    ).toBe(false);

    const cookies = serializeHttpOnlySessionCookies({
      accessToken: 'a.b.c',
      refreshToken: 'd.e.f',
      secure: true,
    });
    expect(cookies[0]).toContain('HttpOnly; Path=/; SameSite=Lax');
    expect(cookies[0]).toContain('; Secure');
  });

  it('sends Bearer auth, credentials include, and normalizes API errors in NexusWebApiClient', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ totalExecutions: 12 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: 'Monthly budget exceeded', code: 'BUDGET_EXCEEDED' }),
          {
            status: 402,
            headers: { 'content-type': 'application/json' },
          }
        )
      );

    const client = new NexusWebApiClient({
      baseUrl: 'http://localhost:3001/api/v1/',
      getAccessToken: (): string => 'jwt.token.val',
      fetchImpl: fetchMock,
    });

    const ok = await client.getExecutionStats(24);
    expect(ok['totalExecutions']).toBe(12);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/executions/stats?hours=24',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({ Authorization: 'Bearer jwt.token.val' }),
      })
    );

    await expect(client.listAgents()).rejects.toMatchObject({
      status: 402,
      code: 'BUDGET_EXCEEDED',
    } satisfies Partial<NexusWebApiError>);
  });

  it('renders /agents workflow DAG, /settings, /login, native <dialog>, and /not-found', () => {
    const agentsHtml = renderToStaticMarkup(<AgentsPage />);
    expect(agentsHtml).toContain('Incident Resolution Workflow Topology');
    expect(agentsHtml).toContain('Triage Agent');

    const settingsHtml = renderToStaticMarkup(<SettingsPage />);
    expect(settingsHtml).toContain('Account access');
    expect(settingsHtml).toContain('n8n Incident Webhook URL');

    const loginHtml = renderToStaticMarkup(<LoginForm />);
    expect(loginHtml).toContain('autoComplete="username"');
    expect(loginHtml).toContain('autoComplete="current-password"');

    const dagHtml = renderToStaticMarkup(
      <WorkflowDagCanvas
        title="Custom Flow"
        nodes={[{ id: 'n1', label: 'Start', role: 'trigger', x: 10, y: 10 }]}
        edges={[]}
      />
    );
    expect(dagHtml).toContain('Custom Flow');

    const modalHtml = renderToStaticMarkup(
      <NexusModalDialog id="test-dlg" title="Confirm" open>
        <p>Body</p>
      </NexusModalDialog>
    );
    expect(modalHtml).toContain('<dialog id="test-dlg"');

    const notFoundHtml = renderToStaticMarkup(<NotFound />);
    expect(notFoundHtml).toContain('404 — NEXUS Route Not Found');
  });

  it('validates /settings webhook URLs, budget boundaries, and cookie policy rendering', () => {
    expect(validateWebhookUrl('')).toBe('Enter an n8n incident webhook URL.');
    expect(validateWebhookUrl('ftp://example.com/hook')).toBe(
      'Webhook URL must be http:// or https://.'
    );
    expect(validateWebhookUrl('not-a-url')).toContain('valid URL');
    expect(validateWebhookUrl('https://n8n.internal/webhook/incident')).toBeNull();

    expect(validateBudgetCap('')).toBe('Enter a monthly budget cap in USD.');
    expect(validateBudgetCap('0')).toContain('positive number');
    expect(validateBudgetCap('-25')).toContain('positive number');
    expect(validateBudgetCap('abc')).toContain('positive number');
    expect(validateBudgetCap('1000001')).toContain('positive number');
    expect(validateBudgetCap('250.50')).toBeNull();

    const bearerHtml = renderToStaticMarkup(
      <SettingsConsole
        organizationName="Test Org"
        enforceHttpOnlyCookies={false}
        monthlyBudgetLimitUsd={250}
      />
    );
    expect(bearerHtml).toContain('Account access');
    expect(bearerHtml).toContain('value="250"');
    expect(bearerHtml).toContain('Service availability');
  });

  it('renders Hick Law navigation tiers, inline confirm-morph buttons, and multi-agent & free-key views', () => {
    const shellHtml = renderToStaticMarkup(
      <NexusNavShell currentRoute="dashboard">
        <p>Main view</p>
      </NexusNavShell>
    );
    expect(shellHtml).toContain('Workspace');
    expect(shellHtml).toContain('Operations tools');
    expect(shellHtml).toContain('3D Studio');
    expect(shellHtml).toContain('All 13');
    expect(shellHtml).toContain('data-frequency="high"');

    const confirmBtnHtml = renderToStaticMarkup(
      <NexusButton variant="primary" confirmState="confirmed" confirmLabel="Saved &amp; Verified">
        Save Settings
      </NexusButton>
    );
    expect(confirmBtnHtml).toContain('data-confirm-state="confirmed"');
    expect(confirmBtnHtml).toContain('nx-icon-morph');
    expect(confirmBtnHtml).toContain('Saved');

    const agentsHtml = renderToStaticMarkup(<AgentsPage />);
    expect(agentsHtml).toContain('Incident resolution workflow');
    expect(agentsHtml).toContain('Shared evidence');
    expect(agentsHtml).toContain('Multi-Agent Orchestration');
    expect(agentsHtml).toContain('Hide controls');
    expect(agentsHtml).toContain('Reset view');

    const settingsHtml = renderToStaticMarkup(<SettingsPage />);
    expect(settingsHtml).toContain('OpenRouter');
    expect(settingsHtml).toContain('Groq');

    const dashboardHtml = renderToStaticMarkup(<LiveIncidents dashboard />);
    expect(dashboardHtml).toContain('Practice workspace');

    const loginSignupHtml = renderToStaticMarkup(<LoginForm />);
    expect(loginSignupHtml).toContain('New to NEXUS? Create an account');
  });
});
