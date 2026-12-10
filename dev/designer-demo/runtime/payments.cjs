const {
  configure,
  verifyDatabase,
  health,
  lifecycle,
} = require('./config.cjs');
configure();
const express = require('express');
const fs = require('fs/promises');
const { createPool } = require('./server/payments/database');
const { createPaymentRouter } = require('./server/payments/router');
(async () => {
  const pool = createPool();
  await verifyDatabase(pool);
  await pool.query('SELECT event_type FROM earnings.payment_event LIMIT 0');
  require('./server/payments/evidence').privateFiles();
  await fs.mkdir(process.env.PAYMENT_EVIDENCE_ROOT, {
    recursive: true,
    mode: 0o700,
  });
  await fs.chmod(process.env.PAYMENT_EVIDENCE_ROOT, 0o700);
  const app = express();
  app.disable('x-powered-by');
  health(app, pool);
  app.use(express.json({ limit: '512kb' }));
  app.use('/admin/payments', createPaymentRouter({ pool }));
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  lifecycle(
    app.listen(3008, '127.0.0.1', () =>
      console.log('Payment ledger service listening'),
    ),
    pool,
  );
})().catch(() => {
  console.error(
    'Payment ledger startup failed. Check private configuration, migrations and evidence volume.',
  );
  process.exit(1);
});
