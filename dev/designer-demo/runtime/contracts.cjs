const {
  configure,
  readOnly,
  verifyDatabase,
  health,
  lifecycle,
} = require('./config.cjs');
configure();
const express = require('express');
const { createPool } = require('./server/admin/database');
const { createAdminRouter } = require('./server/admin/router');

(async () => {
  const pool = createPool();
  await verifyDatabase(pool);
  await pool.query('SELECT capture_id FROM contracts.contract_capture LIMIT 0');
  const stopAllocator =
    require('./server/admin/captureAllocation').startCaptureAllocator(pool);
  process.once('SIGTERM', stopAllocator);
  process.once('SIGINT', stopAllocator);
  const app = express();
  app.disable('x-powered-by');
  health(app, pool);
  app.use('/admin', readOnly);
  app.use(express.json({ limit: '512kb' }));
  app.use('/admin', createAdminRouter({ pool }));
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  lifecycle(
    app.listen(3007, '127.0.0.1', () =>
      console.log('Demo contract service listening'),
    ),
    pool,
  );
})().catch(() => {
  console.error(
    'Contract service startup failed. Check private configuration and database access.',
  );
  process.exit(1);
});
