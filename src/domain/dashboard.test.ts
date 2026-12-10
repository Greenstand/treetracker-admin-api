import { Pool } from 'pg';
import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
const org = '11111111-2222-4333-8444-555555555555';
const req = {
  user: {
    id: org,
    policy: { policies: [{ name: 'org' }], organization: { id: 3488 } },
  },
} as KeycloakRequest;
it('does not fetch any coverage when a member selects another organization', async () => {
  const query = jest
    .fn()
    .mockResolvedValue({ rows: [{ id: org }], rowCount: 1 });
  const s = new AdminDomainService({ query } as unknown as Pool);
  await expect(
    s.projectCoverage(req, {
      organizationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    }),
  ).rejects.toMatchObject({ statusCode: 403 });
  expect(query).toHaveBeenCalledTimes(1);
});
it('requires an organization for a platform map rather than returning every project location', async () => {
  const query = jest.fn(),
    s = new AdminDomainService({ query } as unknown as Pool);
  await expect(
    s.projectCoverage(
      {
        user: { id: org, policy: { policies: [{ name: 'greenstand-admin' }] } },
      } as KeycloakRequest,
      {},
    ),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(query).not.toHaveBeenCalled();
});
it('returns the awaiting-review queue and backlog counts', async () => {
  const sessions = [
    {
      id: org,
      grower_name: 'Fixture grower',
      project_name: 'Fixture project',
      total_sessions: 1,
      total_pending_captures: '12',
    },
  ];
  const query = jest
    .fn()
    .mockResolvedValueOnce({ rows: [{ projects: '1' }] })
    .mockResolvedValueOnce({ rows: sessions });
  const s = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(s, 'organization').mockResolvedValue(org);
  const result = await s.dashboard(req, {});
  expect(result).toEqual({
    projects: '1',
    awaitingReview: sessions,
    awaitingReviewCount: 1,
    pendingCaptureCount: '12',
  });
  expect(query.mock.calls[1][1]).toEqual([org]);
});
