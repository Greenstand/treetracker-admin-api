import { Pool } from 'pg';
import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
const req = {
  user: {
    id: '11111111-2222-4333-8444-555555555555',
    policy: { policies: [{ name: 'greenstand-admin' }] },
  },
} as KeycloakRequest;
it('organization selectors default to active records only', async () => {
  const query = jest.fn().mockResolvedValue({ rows: [] }),
    service = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(service, 'organization').mockResolvedValue(null);
  await service.organizations(req, {});
  expect(query.mock.calls[0][0]).toContain('OR o.active IS TRUE');
  expect(query.mock.calls[0][1][4]).toBe(false);
});
it('allows platform administrators to explicitly inspect retired rows', async () => {
  const query = jest.fn().mockResolvedValue({ rows: [] }),
    service = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(service, 'organization').mockResolvedValue(null);
  await service.organizations(req, { includeInactive: 'true' });
  expect(query.mock.calls[0][1][4]).toBe(true);
});
it('does not grant an org user access to retired organization records', async () => {
  const query = jest.fn(),
    service = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(service, 'organization').mockResolvedValue(null);
  await expect(
    service.organizations(
      {
        user: { ...req.user, policy: { policies: [{ name: 'org' }] } },
      } as KeycloakRequest,
      { includeInactive: true },
    ),
  ).rejects.toMatchObject({ statusCode: 403 });
  expect(query).not.toHaveBeenCalled();
});
