import { Pool } from 'pg';
import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import {
  owedPayments,
  dashboardUsage,
  projectProgress,
} from './dashboardInsights';
import { contractAccess } from './checkout';
import { subscriptionUsage } from './subscriptionUsage';
jest.mock('./checkout', () => ({ contractAccess: jest.fn() }));
jest.mock('./subscriptionUsage', () => ({ subscriptionUsage: jest.fn() }));
const org = '11111111-2222-4333-8444-555555555555';
const owner = {
  user: { id: org, policy: { policies: [{ name: 'org-admin-saas' }] } },
} as KeycloakRequest;
function setup() {
  const query = jest.fn(),
    s = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(s, 'organization').mockResolvedValue(org);
  return { s, query };
}
beforeEach(() => jest.clearAllMocks());
it('does not read payment balances for verification-only staff', async () => {
  const { s, query } = setup();
  expect(
    await owedPayments(
      s,
      {
        user: { id: org, policy: { policies: [{ name: 'org' }] } },
      } as KeycloakRequest,
      {},
    ),
  ).toEqual({ available: false, reason: 'administrator_required' });
  expect(query).not.toHaveBeenCalled();
  expect(contractAccess).not.toHaveBeenCalled();
});
it('does not read payment balances for a lower subscription', async () => {
  const { s, query } = setup();
  (contractAccess as jest.Mock).mockResolvedValue({
    allowed: false,
    plan: 'Root',
  });
  expect(await owedPayments(s, owner, {})).toEqual({
    available: false,
    reason: 'upgrade_required',
  });
  expect(query).not.toHaveBeenCalled();
});
it('keeps currencies separate and scopes recorded debts to the organization', async () => {
  const { s, query } = setup();
  const rows = [
    { currency: 'USD', amount: '12.50', payees: 1, earnings_count: 2 },
    { currency: 'SLL', amount: '800.00', payees: 1, earnings_count: 1 },
  ];
  (contractAccess as jest.Mock).mockResolvedValue({
    allowed: true,
    plan: 'Base',
  });
  query.mockResolvedValue({ rows });
  expect(await owedPayments(s, owner, {})).toEqual({
    available: true,
    rows,
    source: 'linked_calculated_unpaid_earnings',
  });
  expect(query.mock.calls[0][1]).toEqual([org]);
});
it('does not convert an earnings failure to a zero balance', async () => {
  const { s, query } = setup();
  (contractAccess as jest.Mock).mockResolvedValue({ allowed: true });
  query.mockRejectedValue(new Error('Unavailable'));
  await expect(owedPayments(s, owner, {})).rejects.toThrow('Unavailable');
});
it('preserves usage when subscription limits cannot be verified', async () => {
  const { s } = setup();
  const usage = { projects: 2, captures: 30, growers: 5 };
  (subscriptionUsage as jest.Mock).mockResolvedValue(usage);
  (contractAccess as jest.Mock).mockRejectedValue(
    new Error('Billing unavailable'),
  );
  const result = await dashboardUsage(s, owner, {});
  expect(result.usage).toEqual(usage);
  expect(result.plan).toBe(null);
  expect(result.billingUnavailable).toBe(true);
  expect(contractAccess).toHaveBeenCalledWith(s, owner, {}, false);
});
it('does not fetch project progress across an organization boundary', async () => {
  const { s, query } = setup();
  jest
    .spyOn(s, 'organization')
    .mockRejectedValue(
      Object.assign(new Error('Outside membership'), { statusCode: 403 }),
    );
  await expect(projectProgress(s, owner, {})).rejects.toMatchObject({
    statusCode: 403,
  });
  expect(query).not.toHaveBeenCalled();
});
