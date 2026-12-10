const {
  configure,
  readOnly,
  verifyDatabase,
  health,
  lifecycle,
} = require('./config.cjs');
configure();
const express = require('express');
const {
  createDomainPool,
  createDomainRouter,
} = require('./dist/domain/router');
const { AdminDomainService } = require('./dist/domain/service');
const { keycloakAuth } = require('./dist/middleware/keycloakMiddleware');
const directory = require('./dist/services/keycloakAdminService');

(async () => {
  const pool = createDomainPool();
  await verifyDatabase(pool);
  const tables = await pool.query(`SELECT
    to_regclass('stakeholder.project') IS NOT NULL AND
    to_regclass('stakeholder.organization_user') IS NOT NULL AND
    to_regclass('field_data.capture_verification') IS NOT NULL AND
    to_regclass('field_data.session_project_event') IS NOT NULL AND
    to_regclass('herbarium.species_selection_scope') IS NOT NULL AS present`);
  if (!tables.rows[0].present)
    throw new Error('Required dev migrations are missing');
  await pool.query(
    'SELECT operation,capture_allocation FROM treetracker.grower_organization_transfer LIMIT 0',
  );
  const app = express();
  app.disable('x-powered-by');
  health(app, pool);
  app.use('/api', readOnly);
  app.use(express.json({ limit: '512kb' }));
  app.use('/api', keycloakAuth);
  const route = (fn) => (req, res, next) =>
    Promise.resolve()
      .then(() => fn(req))
      .then((value) => res.json(value))
      .catch(next);
  const platform = (req, res, next) =>
    req.user?.policy.policies.some((role) => role.name === 'greenstand-admin')
      ? next()
      : res.status(403).json({ error: 'Platform admin access is required' });
  app.get(
    '/api/keycloak-users/me',
    route((req) => directory.getUserById(req.user.id)),
  );
  app.get(
    '/api/organizations/binding-requests/me',
    route((req) => directory.getOrganizationBinding(req.user.id)),
  );
  app.get(
    '/api/organizations/binding-requests',
    platform,
    route((req) => {
      const skip = Math.max(0, Number(req.query.skip) || 0);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
      return directory.listPendingBindings(skip, limit);
    }),
  );
  app.use(
    '/api/admin-domain',
    createDomainRouter(new AdminDomainService(pool)),
  );
  app.use((_req, res) =>
    res
      .status(404)
      .json({ error: 'Endpoint not included in this domain-model demo' }),
  );
  app.use((error, _req, res, _next) => {
    const status = error.statusCode || 500;
    res
      .status(status)
      .json({
        error: error.statusCode ? error.message : 'Demo service unavailable',
      });
  });
  lifecycle(
    app.listen(3000, '0.0.0.0', () => console.log('Demo API listening')),
    pool,
  );
})().catch(() => {
  console.error(
    'Demo API startup failed. Check private configuration, database access and required migrations.',
  );
  process.exit(1);
});
