import { matchingRequest, matchingCapturePath } from './matching';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
const id = '11111111-2222-4333-8444-555555555555',
  req = { headers: { authorization: 'Bearer original' } } as KeycloakRequest,
  prior = process.env.MATCHING_SERVICE_URL;
beforeEach(() => {
  process.env.MATCHING_SERVICE_URL = 'https://matching.internal';
});
afterEach(() => {
  jest.restoreAllMocks();
  if (prior === undefined) delete process.env.MATCHING_SERVICE_URL;
  else process.env.MATCHING_SERVICE_URL = prior;
});
it('forwards original identity and versioned matching command to the owner only', async () => {
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({
      ok: true,
      json: async () => ({ tree_id: id }),
    } as Response);
  const body = {
    organizationId: id,
    captureVersion: 'version',
    reason: 'same tree',
  };
  await matchingRequest(req, '/' + id + '/decision', {}, body);
  expect(fetcher).toHaveBeenCalledWith(
    'https://matching.internal/admin/matching/' + id + '/decision?',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      headers: expect.objectContaining({ Authorization: 'Bearer original' }),
      body: JSON.stringify(body),
    }),
  );
});
it('fails closed on missing owner or insecure non-loopback transport', async () => {
  delete process.env.MATCHING_SERVICE_URL;
  await expect(matchingRequest(req, '')).rejects.toMatchObject({
    statusCode: 503,
  });
  process.env.MATCHING_SERVICE_URL = 'http://matching.internal';
  await expect(matchingRequest(req, '')).rejects.toMatchObject({
    statusCode: 503,
  });
});
it('preserves stale conflicts without performing local matching', async () => {
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Capture changed' }),
    } as Response);
  await expect(
    matchingRequest(req, '/' + id + '/decision', {}, {}),
  ).rejects.toMatchObject({ statusCode: 409, message: 'Capture changed' });
});
it('validates capture UUIDs before constructing owner paths', () => {
  expect(matchingCapturePath(id)).toBe('/' + id);
  expect(() => matchingCapturePath('../other')).toThrow('UUID');
});
it('preserves the bounded session/project/date filters in queue reads', async () => {
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({
      ok: true,
      json: async () => ({ rows: [] }),
    } as Response);
  await matchingRequest(req, '', {
    organizationId: id,
    sessionId: id,
    startDate: '2026-12-01',
    size: 25,
    unexpected: 'discard',
  });
  expect(String(fetcher.mock.calls[0][0])).toContain('startDate=2026-12-01');
  expect(String(fetcher.mock.calls[0][0])).not.toContain('unexpected');
});
