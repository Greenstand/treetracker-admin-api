import { Pool } from 'pg';
import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { transferGrower } from './growerTransfer';
const a = '11111111-2222-4333-8444-555555555555',
  b = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const admin = {
  user: { id: a, policy: { policies: [{ name: 'greenstand-admin' }] } },
} as KeycloakRequest;
const body = {
  organization_id: b,
  requestId: b,
  reason: 'Add independent membership',
  updated_at: '2026-12-01T00:00:00Z',
};
it('membership addition preserves primary organization, other affiliations, enrollments and observations', async () => {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('SELECT * FROM treetracker.grower_organization_transfer'))
      return { rows: [], rowCount: 0 };
    if (
      sql.includes('SELECT id,organization_id FROM treetracker.grower_account')
    )
      return { rows: [{ id: a, organization_id: a }], rowCount: 1 };
    if (sql.includes('SELECT id,status FROM treetracker.grower_account_org'))
      return { rows: [], rowCount: 0 };
    return { rows: [{ id: b }], rowCount: 1 };
  });
  const release = jest.fn(),
    s = new AdminDomainService({
      connect: jest.fn().mockResolvedValue({ query, release }),
    } as unknown as Pool);
  const result = await transferGrower(s, admin, a, body);
  expect(result.closedAssignments).toBe(0);
  expect(result.allocatedSessions).toBe(0);
  const writes = query.mock.calls
    .map(([sql]) => sql)
    .filter((sql) => /^(UPDATE|DELETE)/.test(sql));
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatch('SET updated_at=');
  expect(writes[0]).not.toMatch('SET organization_id=');
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining(
      'INSERT INTO treetracker.grower_organization_transfer',
    ),
    expect.arrayContaining(['membership_add']),
  );
  expect(release).toHaveBeenCalled();
});
it('requires a project for an explicit allocation rather than using the primary organization', async () => {
  const connect = jest.fn(),
    s = new AdminDomainService({ connect } as unknown as Pool);
  await expect(
    transferGrower(s, admin, a, { ...body, allocate_unassigned: true }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(connect).not.toHaveBeenCalled();
});
it('does not allow an org admin to change memberships or allocation', async () => {
  const connect = jest.fn(),
    s = new AdminDomainService({ connect } as unknown as Pool);
  await expect(
    transferGrower(
      s,
      {
        user: { id: a, policy: { policies: [{ name: 'org-admin-saas' }] } },
      } as KeycloakRequest,
      a,
      body,
    ),
  ).rejects.toMatchObject({ statusCode: 403 });
  expect(connect).not.toHaveBeenCalled();
});
