const { test } = require('node:test');
const assert = require('node:assert/strict');
const { frontendEnvironment } = require('../runtime/frontend-env.cjs');
const {
  configure,
  readOnly,
  verifyDatabase,
} = require('../runtime/config.cjs');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

test('frontend uses the demo backend and never inherits production or secret configuration', () => {
  const text = frontendEnvironment({
    PUBLIC_ORIGIN: 'https://demo.example.com',
    KEYCLOAK_URL: 'https://dev-k8s.treetracker.org/keycloak',
    KEYCLOAK_REALM: 'treetracker',
    KEYCLOAK_CLIENT_ID: 'demo',
    DATABASE_URL: 'secret-database-value',
    STRIPE_SECRET_KEY: 'secret-stripe-value',
  });
  assert.match(text, /REACT_APP_DOMAIN_API_ROOT=https:\/\/demo.example.com/);
  assert.match(
    text,
    /REACT_APP_QUERY_API_ROOT=https:\/\/demo.example.com\/legacy\/query_api/,
  );
  assert.doesNotMatch(text, /secret-|prod-k8s|127\.0\.0\.1/);
});

test('frontend rejects malformed origin and non-dev Keycloak', () => {
  assert.throws(() =>
    frontendEnvironment({ PUBLIC_ORIGIN: 'https://demo.example.com/path' }),
  );
  assert.throws(() =>
    frontendEnvironment({ PUBLIC_ORIGIN: 'http://demo.example.com' }),
  );
  assert.throws(() =>
    frontendEnvironment({
      PUBLIC_ORIGIN: 'https://demo.example.com',
      KEYCLOAK_URL: 'https://production.example.com',
    }),
  );
});

test('read-only mode blocks every mutation and permits reads without invoking handlers', () => {
  const previous = process.env.DEMO_READ_ONLY;
  try {
    delete process.env.DEMO_READ_ONLY;
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      let next = false,
        status;
      const response = {
        status(value) {
          status = value;
          return this;
        },
        json() {},
      };
      readOnly({ method }, response, () => {
        next = true;
      });
      assert.equal(status, 403);
      assert.equal(next, false);
    }
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      let next = false;
      readOnly({ method }, {}, () => {
        next = true;
      });
      assert.equal(next, true);
    }
    process.env.DEMO_READ_ONLY = 'false';
    let next = false;
    readOnly({ method: 'POST' }, {}, () => {
      next = true;
    });
    assert.equal(next, true);
  } finally {
    if (previous === undefined) delete process.env.DEMO_READ_ONLY;
    else process.env.DEMO_READ_ONLY = previous;
  }
});

test('database identity check refuses an unexpected database', async () => {
  const previous = process.env.EXPECTED_DATABASE;
  try {
    process.env.EXPECTED_DATABASE = 'treetracker';
    await assert.rejects(
      verifyDatabase({
        query: async () => ({ rows: [{ name: 'production' }] }),
      }),
    );
    await verifyDatabase({
      query: async () => ({ rows: [{ name: 'treetracker' }] }),
    });
  } finally {
    if (previous === undefined) delete process.env.EXPECTED_DATABASE;
    else process.env.EXPECTED_DATABASE = previous;
  }
});

test('runtime secrets cannot override routing and reject live Stripe or CA overrides', () => {
  const folder = mkdtempSync(join(tmpdir(), 'demo-runtime-test-'));
  const snapshot = { ...process.env };
  try {
    Object.assign(process.env, {
      KEYCLOAK_URL: 'https://dev-k8s.treetracker.org/keycloak',
      DEMO_READ_ONLY: 'true',
      PGSSLROOTCERT: join(folder, 'ca.crt'),
      EXPECTED_DATABASE_HOST: 'example.com',
    });
    writeFileSync(process.env.PGSSLROOTCERT, 'test CA placeholder');
    const file = join(folder, 'runtime.env');
    const db =
      'DATABASE_URL=postgresql://user:placeholder@example.com/treetracker\n';
    writeFileSync(
      file,
      db + 'CONTRACT_SERVICE_URL=http://untrusted.example.com\n',
    );
    assert.throws(() => configure(file), /Unsupported/);
    writeFileSync(file, db + 'STRIPE_SECRET_KEY=sk_live_placeholder\n');
    assert.throws(() => configure(file), /sandbox/);
    delete process.env.STRIPE_SECRET_KEY;
    writeFileSync(file, db.trim() + '?sslmode=no-verify\n');
    assert.throws(() => configure(file), /SSL query/);
    writeFileSync(
      file,
      db +
        'MATCHING_DATABASE_URL=postgresql://user:placeholder@other.example/treetracker\n',
    );
    assert.throws(() => configure(file), /Database host/);
    delete process.env.MATCHING_DATABASE_URL;
    writeFileSync(file, db);
    configure(file);
    assert.equal(
      process.env.DATABASE_URL,
      'postgresql://user:placeholder@example.com/treetracker',
    );
  } finally {
    for (const key of Object.keys(process.env))
      if (!(key in snapshot)) delete process.env[key];
    Object.assign(process.env, snapshot);
    rmSync(folder, { recursive: true, force: true });
  }
});

test('local development permits HTTP loopback but not remote or lookalike hosts', () => {
  const config = {
    KEYCLOAK_URL: 'https://dev-k8s.treetracker.org/keycloak',
    KEYCLOAK_REALM: 'treetracker',
    KEYCLOAK_CLIENT_ID: 'treetracker-admin-local',
  };
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    assert.match(
      frontendEnvironment({ ...config, PUBLIC_ORIGIN: `http://${host}:18082` }),
      /REACT_APP_DOMAIN_API_ROOT=http:/,
    );
  }
  for (const origin of [
    'http://192.168.1.10:18082',
    'http://localhost.example.com:18082',
    'http://127.0.0.1:18082/',
    'http://user:password@127.0.0.1:18082',
    'ftp://localhost:18082',
  ]) {
    assert.throws(() =>
      frontendEnvironment({ ...config, PUBLIC_ORIGIN: origin }),
    );
  }
});
