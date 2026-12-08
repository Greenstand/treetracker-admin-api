const {
  configure,
  verifyDatabase,
  health,
  lifecycle,
} = require('./config.cjs');
configure();
const express = require('express');
const { createPool } = require('./server/matching/database'),
  { createMatchingRouter } = require('./server/matching/router');
(async () => {
  const pool = createPool();
  await verifyDatabase(pool);
  await pool.query('SELECT id FROM treetracker.capture_matching_event LIMIT 0');
  const app = express();
  app.disable('x-powered-by');
  health(app, pool);
  app.use(express.json({ limit: '128kb' }));
  app.use('/admin/matching', createMatchingRouter({ pool }));
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  lifecycle(
    app.listen(3009, '127.0.0.1', () =>
      console.log('Matching owner listening'),
    ),
    pool,
  );
})().catch(() => {
  console.error(
    'Matching owner startup failed; check private configuration and migration.',
  );
  process.exit(1);
});
