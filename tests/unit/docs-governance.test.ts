import fs from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('Phase 59 & Phase 60 Architecture Decision Records & Threat Model verification', () => {
  it('verifies 5+ immutable ADRs follow required Context/Decision/Consequences/Alternatives structure', async () => {
    const adrDir = path.resolve(__dirname, '..', '..', 'docs', 'adr');
    const files = (await fs.readdir(adrDir)).filter((f) => /^\d{3}-.*\.md$/.test(f)).sort();
    expect(files.length).toBeGreaterThanOrEqual(5);

    for (const file of files) {
      const content = await fs.readFile(path.join(adrDir, file), 'utf8');
      expect(content).toContain('Accepted (Immutable)');
      expect(content).toContain('## Context');
      expect(content).toContain('## Decision');
      expect(content).toContain('## Consequences');
      expect(content).toContain('## Alternatives Considered');
    }

    const readme = await fs.readFile(path.join(adrDir, 'README.md'), 'utf8');
    expect(readme).toContain('Immutable Records');
  });

  it('verifies Threat Model documents all 6 threats, OWASP Agentic AI Security, quarterly review & red-team links', async () => {
    const threatPath = path.resolve(
      __dirname,
      '..',
      '..',
      'docs',
      'threat-model',
      'security-threats.md'
    );
    const content = await fs.readFile(threatPath, 'utf8');
    expect(content).toContain('OWASP Agentic AI Security');
    expect(content).toContain('Quarterly');
    expect(content).toContain('Likelihood');
    expect(content).toContain('Impact');
    expect(content).toContain('Mitigation');
    expect(content).toContain('Detection');
    expect(content).toContain('Residual Risk');
    expect(content).toContain('Prompt Injection');
    expect(content).toContain('Tool Misuse');
    expect(content).toContain('Credential & Secret Leakage');
    expect(content).toContain('Cross-Tenant Data Access');
    expect(content).toContain('Replay Attacks');
    expect(content).toContain('Budget Abuse');
    expect(content).toContain('threat-model-redteam.test.ts');
  });
});
