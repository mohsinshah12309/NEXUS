import { describe, expect, it } from 'vitest';

import { authorizeResourceAccess } from './index';
const base = {
  actorOrganizationId: 'one',
  resourceOrganizationId: 'one',
  action: 'read-logs',
  knownActions: ['read-logs'],
  resource: 'api',
  incidentResources: ['api'],
  scopes: ['resource:api'],
};
describe('resource ABAC', () => {
  it('allows exact tenant/resource/action grants', () =>
    expect(authorizeResourceAccess(base).allowed).toBe(true));
  it.each([
    { resourceOrganizationId: 'two' },
    { actorOrganizationId: '' },
    { action: 'unknown' },
    { action: 'READ-LOGS' },
    { resource: 'api-admin' },
    { scopes: ['resource:ap*'] },
    { environment: 'prod' },
    { scopes: [] },
    { incidentResources: [] },
  ])('denies unmatched attributes %j', (patch) =>
    expect(authorizeResourceAccess({ ...base, ...patch }).allowed).toBe(false)
  );
});
