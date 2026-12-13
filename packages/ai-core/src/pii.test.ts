import { expect, it } from 'vitest';

import { validateLLMRequestControls } from './index';
it('redacts PII in both prompt channels before provider submission', () => {
  const result = validateLLMRequestControls({
    prompt: 'Contact person@example.test +1 (212) 555-1234',
    systemPrompt: 'SSN 123-45-6789',
  });
  expect(result.safePrompt).not.toContain('person@example.test');
  expect(result.safePrompt).not.toContain('555-1234');
  expect(result.safeSystemPrompt).not.toContain('123-45-6789');
});
