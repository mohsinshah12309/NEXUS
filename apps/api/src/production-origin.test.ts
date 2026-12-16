import { it, expect } from 'vitest';

import { productionOrigins } from './app';
it('requires canonical production origins with no implicit previews', () => {
  expect(productionOrigins()).toEqual([]);
  expect(productionOrigins('https://one.example, https://two.example')).toEqual([
    'https://one.example',
    'https://two.example',
  ]);
  for (const value of [
    'https://*.vercel.app',
    'https://one.example/path',
    'https://user@one.example',
    'http://one.example',
    'null',
    'chrome-extension://test',
  ])
    expect(() => productionOrigins(value)).toThrow();
});
