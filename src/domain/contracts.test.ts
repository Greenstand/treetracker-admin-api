import { Pool } from 'pg';
import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import {
  saveContract,
  saveAgreement,
  workerVerification,
  contractServiceRequest,
  contractCaptures,
} from './contracts';
const id = '11111111-2222-4333-8444-555555555555';
const req = {
  headers: { authorization: 'Bearer fixture-original-token' },
  user: { id },
} as KeycloakRequest;
const original = process.env.CONTRACT_SERVICE_URL;
it('forwards scoped allocation history and paging without reading or writing the owner ledger', async () => {
  const query = jest.fn(),
    s = new AdminDomainService({ query } as unknown as Pool);
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({
      ok: true,
      json: async () => ({ rows: [], hasNext: false }),
    } as Response);
  await contractCaptures(s, req, id, { organizationId: id, page: 2, size: 25 });
  expect(String(fetcher.mock.calls[0][0])).toContain(
    '/contracts/' + id + '/captures?organizationId=' + id,
  );
  expect(String(fetcher.mock.calls[0][0])).toContain('page=2');
  expect(query).not.toHaveBeenCalled();
});
beforeEach(() => {
  process.env.CONTRACT_SERVICE_URL = 'https://contracts.internal';
});
afterEach(() => {
  jest.restoreAllMocks();
  if (original === undefined) delete process.env.CONTRACT_SERVICE_URL;
  else process.env.CONTRACT_SERVICE_URL = original;
});
it('forwards the original bearer token and body without performing a database write', async () => {
  const query = jest.fn(),
    connect = jest.fn(),
    s = new AdminDomainService({ query, connect } as unknown as Pool);
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({ ok: true, json: async () => ({ id }) } as Response);
  const body = { project_id: id, reason: 'Fixture' };
  await saveContract(s, req, undefined, body);
  expect(fetcher).toHaveBeenCalledWith(
    'https://contracts.internal/admin/contracts',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer fixture-original-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
  );
  expect(query).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});
it('fails closed when the owner is unconfigured rather than writing locally', async () => {
  delete process.env.CONTRACT_SERVICE_URL;
  await expect(
    contractServiceRequest(req, '/contracts', 'POST', {}),
  ).rejects.toMatchObject({ statusCode: 503 });
});
it('requires the original bearer identity instead of trusting a normalized user object alone', async () => {
  await expect(
    contractServiceRequest({ user: req.user } as KeycloakRequest, '/contracts'),
  ).rejects.toMatchObject({ statusCode: 401 });
});
it('preserves owner conflicts and safe error messages', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({ error: 'Contract changed' }),
  } as Response);
  await expect(
    contractServiceRequest(req, '/contracts/' + id, 'PATCH', {}),
  ).rejects.toMatchObject({ statusCode: 409, message: 'Contract changed' });
});
it('does not fall back to local persistence after an owner outage', async () => {
  const query = jest.fn(),
    connect = jest.fn(),
    s = new AdminDomainService({ query, connect } as unknown as Pool);
  jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Unavailable'));
  await expect(saveAgreement(s, req, undefined, {})).rejects.toMatchObject({
    statusCode: 503,
  });
  expect(query).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});
it('proxies worker approval records to the owner', async () => {
  const s = new AdminDomainService({} as Pool);
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({ ok: true, json: async () => ({ id }) } as Response);
  await workerVerification(s, req, id, { outcome: 'approved' });
  expect(fetcher.mock.calls[0][0]).toBe(
    'https://contracts.internal/admin/growers/' + id + '/worker-verification',
  );
  expect(fetcher.mock.calls[0][1]?.method).toBe('POST');
});
