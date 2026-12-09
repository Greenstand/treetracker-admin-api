import { createDomainPool } from './router';
jest.mock('../datasources/config', () => ({
  __esModule: true,
  default: () => ({
    url: 'postgresql://fixture:secret@127.0.0.1/test',
    ssl: false,
  }),
}));
it('handles idle connection loss without crashing or logging connection secrets', async () => {
  const prior = process.env.PGSSLROOTCERT;
  delete process.env.PGSSLROOTCERT;
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const pool = createDomainPool();
  try {
    expect(() =>
      pool.emit('error', new Error('sensitive connection details')),
    ).not.toThrow();
    expect(log).toHaveBeenCalledWith(
      'Admin API: idle database connection lost; reconnecting on demand',
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive');
  } finally {
    await pool.end();
    log.mockRestore();
    if (prior !== undefined) process.env.PGSSLROOTCERT = prior;
  }
});
