import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import FailureLabPage from '../../app/failure-lab/page';

import { FailureLabDashboard } from './FailureLabDashboard';

describe('Phase 54 Failure Lab Chaos Injection UI unit tests', () => {
  it('renders all 6 chaos scenarios, configuration fields, resilience score, safety guard & PDF export', () => {
    const html = renderToStaticMarkup(<FailureLabPage />);
    expect(html).toContain('Failure Lab Chaos Console');
    expect(html).toContain('llm_timeout');
    expect(html).toContain('worker_crash');
    expect(html).toContain('duplicate_webhook');
    expect(html).toContain('malformed_json');
    expect(html).toContain('prompt_injection');
    expect(html).toContain('budget_exceeded');
    expect(html).toContain('Run Chaos Test');
    expect(html).toContain('100.0%');
    expect(html).toContain('Download Chaos PDF');
    expect(html).toContain('Safety Guard: staging');

    const prodLockedHtml = renderToStaticMarkup(
      <FailureLabDashboard organizationName="Prod Org" environment="production" />
    );
    expect(prodLockedHtml).toContain('Safety Guard: production');
    expect(prodLockedHtml).toContain('disabled=""');
  });
});
