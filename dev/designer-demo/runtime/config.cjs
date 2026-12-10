const { readFileSync } = require('node:fs');

function configure(secretPath = '/run/secrets/runtime_env') {
  const values = require('dotenv').parse(readFileSync(secretPath));
  const allowed = new Set([
    'DATABASE_URL',
    'CONTRACT_DATABASE_URL',
    'PAYMENT_DATABASE_URL',
    'MATCHING_DATABASE_URL',
    'KEYCLOAK_ADMIN_ID',
    'KEYCLOAK_ADMIN_CLIENT_SECRET',
    'STRIPE_SECRET_KEY',
    'STRIPE_PRICE_SEED',
    'STRIPE_PRICE_ROOT',
    'STRIPE_PRICE_BASE',
    'STRIPE_PRICE_CROWN',
    'STRIPE_RETURN_URL',
  ]);
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.has(key))
      throw new Error('Unsupported runtime secret setting');
    if (value) process.env[key] = value;
  }
  if (process.env.KEYCLOAK_URL !== 'https://dev-k8s.treetracker.org/keycloak')
    throw new Error('This package supports dev Keycloak only');
  if (!['true', 'false'].includes(process.env.DEMO_READ_ONLY))
    throw new Error('Set DEMO_READ_ONLY explicitly');
  for (const value of [
    process.env.DATABASE_URL,
    process.env.CONTRACT_DATABASE_URL,
    process.env.PAYMENT_DATABASE_URL,
    process.env.MATCHING_DATABASE_URL,
  ].filter(Boolean)) {
    const database = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(database.protocol))
      throw new Error('PostgreSQL URL required');
    if (
      !process.env.EXPECTED_DATABASE_HOST ||
      database.hostname !== process.env.EXPECTED_DATABASE_HOST
    )
      throw new Error(
        'Database host does not match the confirmed dev endpoint',
      );
    // pg connection-string SSL parameters can override the explicit CA settings.
    for (const name of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert'])
      if (database.searchParams.has(name))
        throw new Error(
          'Remove SSL query parameters; the mounted CA configures TLS',
        );
  }
  if (!process.env.DATABASE_URL)
    throw new Error('Database credential is required');
  if (!process.env.PGSSLROOTCERT) throw new Error('Database CA is required');
  readFileSync(process.env.PGSSLROOTCERT);
  const stripe = process.env.STRIPE_SECRET_KEY;
  if (stripe && !/^(sk|rk)_test_/.test(stripe))
    throw new Error('Only Stripe sandbox keys are permitted');
  if (
    stripe &&
    ['SEED', 'ROOT', 'BASE', 'CROWN'].some(
      (tier) => !/^price_/.test(process.env['STRIPE_PRICE_' + tier] || ''),
    )
  )
    throw new Error('Configure all four sandbox price IDs');
}

function readOnly(req, res, next) {
  if (
    process.env.DEMO_READ_ONLY !== 'false' &&
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
  )
    return res.status(403).json({
      error: 'This designer demo is read-only. Changes are disabled.',
    });
  next();
}

async function verifyDatabase(pool) {
  const result = await pool.query('SELECT current_database() AS name');
  if (
    !process.env.EXPECTED_DATABASE ||
    result.rows[0].name !== process.env.EXPECTED_DATABASE
  )
    throw new Error(
      'Database identity does not match configured test database',
    );
}

function health(app, pool) {
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
}

function lifecycle(server, pool) {
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      const deadline = setTimeout(() => process.exit(1), 10000);
      deadline.unref();
      server.close(() => pool.end().then(() => process.exit(0)));
    });
}
module.exports = { configure, readOnly, verifyDatabase, health, lifecycle };
