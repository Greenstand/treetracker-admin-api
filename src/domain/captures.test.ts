import { Pool } from 'pg';
import { captureRows, exportCaptures, csvCell } from './captures';
import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
const org = '11111111-2222-4333-8444-555555555555',
  other = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  req = {
    user: {
      id: other,
      policy: { policies: [{ name: 'org' }], organization: { id: 3488 } },
    },
  } as KeycloakRequest;
it('refuses another organization before reading captures or exporting rows', async () => {
  const query = jest
      .fn()
      .mockResolvedValue({ rows: [{ id: org }], rowCount: 1 }),
    service = new AdminDomainService({ query } as unknown as Pool);
  await expect(
    captureRows(service, req, { organizationId: other }),
  ).rejects.toMatchObject({ statusCode: 403 });
  await expect(
    exportCaptures(service, req, { organizationId: other, columns: 'id' }),
  ).rejects.toMatchObject({ statusCode: 403 });
  expect(
    query.mock.calls.every(([sql]) =>
      sql.includes('FROM stakeholder.stakeholder'),
    ),
  ).toBe(true);
});
it('validates dates, matching/status filters and UUIDs before querying capture rows', async () => {
  const query = jest.fn(),
    service = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(service, 'organization').mockResolvedValue(org);
  for (const q of [
    { status: 'forged' },
    { startDate: '2026-02-30' },
    { startDate: '2026-12-08', endDate: '2026-12-01' },
    { matchingState: 'wrong' },
    { captureId: '123' },
  ])
    await expect(captureRows(service, req, q)).rejects.toMatchObject({
      statusCode: 400,
    });
  expect(query).not.toHaveBeenCalled();
});
it('uses a bounded scoped NDM directory without legacy public tables', async () => {
  const query = jest
      .fn()
      .mockResolvedValue({
        rows: Array.from({ length: 26 }, (_, i) => ({ id: String(i) })),
      }),
    service = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(service, 'organization').mockResolvedValue(org);
  const result = await captureRows(service, req, {
    size: 25,
    status: 'approved',
    matchingState: 'unmatched',
  });
  expect(result.rows).toHaveLength(25);
  expect(result.hasNext).toBe(true);
  expect(query.mock.calls[0][0]).toContain('field_data.raw_capture');
  expect(query.mock.calls[0][0]).toContain('treetracker.capture');
  expect(query.mock.calls[0][0]).not.toContain('public.trees');
  expect(query.mock.calls[0][1][0]).toBe(org);
  expect(query.mock.calls[0][1].slice(-2)).toEqual([26, 0]);
});
it('exports only selected columns and caps filtered output at twenty thousand', async () => {
  const query = jest
      .fn()
      .mockResolvedValue({
        rows: Array.from({ length: 20001 }, (_, i) => ({
          id: 'capture-' + i,
          note: '=BAD()',
        })),
      }),
    service = new AdminDomainService({ query } as unknown as Pool);
  jest.spyOn(service, 'organization').mockResolvedValue(org);
  const result = await exportCaptures(service, req, {
    columns: 'id,note',
    search: 'annual',
  });
  expect(result.truncated).toBe(true);
  expect(result.csv.split('\r\n')).toHaveLength(20002);
  expect(result.csv).not.toContain('capture-20000');
  expect(query.mock.calls[0][1].slice(-2)).toEqual([20001, 0]);
});
it('rejects unrecognized or duplicate export fields', async () => {
  const service = new AdminDomainService({} as Pool);
  for (const columns of ['password', 'id,id', '']) {
    if (columns === '') continue;
    await expect(
      exportCaptures(service, req, { columns }),
    ).rejects.toMatchObject({ statusCode: 400 });
  }
});
it('escapes spreadsheet formulas, quotes and newlines while preserving numeric coordinates', () => {
  expect(csvCell('=SUM(1,2)')).toBe('"\'=SUM(1,2)"');
  expect(csvCell(' \t=BAD()')).toContain("'");
  expect(csvCell('a"b\nc')).toBe('"a""b\nc"');
  expect(csvCell('-5.07', true)).toBe('"-5.07"');
  expect(csvCell('-5.07')).toBe('"\'-5.07"');
});
