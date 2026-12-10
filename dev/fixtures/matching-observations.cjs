// Dev-only positive matching examples. No existing records are updated; default rolls back.
const assert = require('node:assert/strict'),
  { createHash } = require('node:crypto');
const batch = 'synthetic-matching-20261208-v1';
const targets = [
  {
    key: 'esea',
    org: 'a7030f40-e681-4c86-9bbb-0d3a538b67d7',
    code: 'DEMO-TZ-01',
    lat: -6.814,
    lon: 37.66,
    ref: 812082000000,
  },
  {
    key: 'fcc',
    org: 'ae7faf5d-46e2-4944-a6f9-5e65986b2e03',
    code: 'DEMO-FCC-TZ-01',
    lat: -5.064,
    lon: 39.08,
    ref: 812083000000,
  },
];
const id = (key) => {
  const h = createHash('sha256')
    .update(batch + ':' + key)
    .digest('hex');
  return (
    h.slice(0, 8) +
    '-' +
    h.slice(8, 12) +
    '-4' +
    h.slice(13, 16) +
    '-8' +
    h.slice(17, 20) +
    '-' +
    h.slice(20, 32)
  );
};
async function seed(pool, apply = false) {
  const db = await pool.connect();
  try {
    const identity = (
      await db.query(
        'select current_database() db,inet_server_addr()::text server',
      )
    ).rows[0];
    assert.equal(identity.db, 'treetracker');
    assert.equal(identity.server, '64.227.49.124/32');
    await db.query('BEGIN');
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [
      batch,
    ]);
    const result = [];
    for (const t of targets) {
      const source = (
        await db.query(
          `select p.id project_id,g.id grower_id,w.id wallet_id,w.wallet,s.device_configuration_id,c.image_url,o.org_name from stakeholder.project p join stakeholder.project_grower pg on pg.project_id=p.id join treetracker.grower_account g on g.id=pg.grower_account_id join field_data.wallet_registration w on w.grower_account_id=g.id join field_data.session s on s.originating_wallet_registration_id=w.id join treetracker.capture c on c.session_id=s.id join stakeholder.stakeholder o on o.id=p.organization_id and o.active where p.organization_id=$1 and p.code=$2 and g.first_name='Amina' order by s.created_at limit 1`,
          [t.org, t.code],
        )
      ).rows[0];
      assert(source, 'Expected synthetic project and grower missing');
      assert.equal(
        (
          await db.query('select 1 from field_data.session where id=$1', [
            id(t.key + '-followup'),
          ])
        ).rowCount,
        0,
        'Matching fixture already exists',
      );
      for (const round of ['baseline', 'followup']) {
        const session = id(t.key + '-' + round),
          segment = id(t.key + '-' + round + '-segment'),
          time =
            round === 'baseline'
              ? '2026-11-04T05:00:00Z'
              : '2026-12-07T05:00:00Z',
          upload = new Date(Date.parse(time) + 3 * 3600000),
          points = [];
        await db.query(
          `insert into field_data.session(id,device_configuration_id,originating_wallet_registration_id,target_wallet,organization,organization_id,project_id,start_time,created_at,processed_at,re_tracking,bulk_pack_file_name) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11)`,
          [
            session,
            source.device_configuration_id,
            source.wallet_id,
            source.wallet,
            source.org_name,
            t.org,
            source.project_id,
            time,
            upload,
            round === 'followup',
            batch,
          ],
        );
        for (let n = 0; n < (round === 'baseline' ? 3 : 4); n++) {
          const capture = id(t.key + '-' + round + '-' + n),
            tree = id(t.key + '-tree-' + n),
            lat = t.lat + (n === 2 ? 0.00018 : 0),
            lon =
              t.lon +
              (n === 1 ? 0.00018 : n === 3 ? 0.0008 : 0) +
              (round === 'followup' && n < 3 ? 0.000018 : 0),
            captured = new Date(Date.parse(time) + (n * 180 + 60) * 1000);
          points.push([lon, lat]);
          await db.query(
            `insert into field_data.raw_capture(id,reference_id,image_url,lat,lon,gps_accuracy,note,status,captured_at,created_at,updated_at,session_id,extra_attributes,bulk_pack_file_name) values($1,$2,$3,$4,$5,4,$6,'approved',$7,$8,$9,$10,$11,$12)`,
            [
              capture,
              -t.ref - (round === 'followup' ? 100 : 0) - n,
              source.image_url,
              lat,
              lon,
              'Synthetic ' +
                round +
                ' observation for manual matching / ' +
                batch,
              captured,
              upload,
              new Date(+upload + 3600000),
              session,
              JSON.stringify({ synthetic: true, fixture_batch: batch }),
              batch,
            ],
          );
          await db.query(
            `insert into treetracker.capture(id,reference_id,image_url,lat,lon,gps_accuracy,note,attributes,estimated_geographic_location,estimated_geometric_location,device_configuration_id,session_id,grower_account_id,planting_organization_id,captured_at,created_at,updated_at) select id,reference_id,image_url,lat,lon,4,note,extra_attributes,ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326)::geography,ST_SetSRID(ST_MakePoint(lon::float8,lat::float8),4326),$2,session_id,$3,$4,captured_at,updated_at,updated_at from field_data.raw_capture where id=$1`,
            [capture, source.device_configuration_id, source.grower_id, t.org],
          );
          if (round === 'baseline') {
            await db.query(
              `insert into treetracker.tree(id,latest_capture_id,image_url,lat,lon,estimated_geographic_location,estimated_geometric_location,created_at,updated_at,attributes) select $2,id,image_url,lat,lon,estimated_geographic_location,estimated_geometric_location,captured_at,updated_at,attributes from treetracker.capture where id=$1`,
              [capture, tree],
            );
            await db.query(
              'update treetracker.capture set tree_id=$2 where id=$1',
              [capture, tree],
            );
          }
          await db.query(
            `insert into field_data.capture_verification(id,request_id,request_hash,capture_id,organization_id,reviewer_id,decision,annotations,previous_updated_at,created_at) select $2,$3,$4,id,$5,$6,'approved',jsonb_build_object('synthetic',true,'fixture_batch',$7::text,'actor','synthetic fixture generator'),created_at,updated_at from field_data.raw_capture where id=$1`,
            [
              capture,
              id('audit-' + capture),
              id('request-' + capture),
              createHash('sha256')
                .update(batch + capture)
                .digest('hex'),
              t.org,
              id('synthetic-reviewer'),
              batch,
            ],
          );
        }
        await db.query(
          `insert into field_data.session_segment(id,session_id,starts_at,ends_at,processed_at,created_at,convex_hull) values($1,$2,$3,$4,$5,$5,ST_ConvexHull(ST_SetSRID(ST_GeomFromGeoJSON($6),4326)))`,
          [
            segment,
            session,
            time,
            new Date(Date.parse(time) + 15 * 60000),
            upload,
            JSON.stringify({ type: 'MultiPoint', coordinates: points }),
          ],
        );
        await db.query(
          'update field_data.raw_capture set session_segment_id=$2 where session_id=$1',
          [session, segment],
        );
      }
      const checks = (
        await db.query(
          `select c.id,count(tree.id)::int n from treetracker.capture c left join treetracker.tree tree on tree.status='active' and ST_DWithin(c.estimated_geographic_location,tree.estimated_geographic_location,6) and exists(select 1 from treetracker.capture old join field_data.session s on s.id=old.session_id where old.tree_id=tree.id and old.planting_organization_id=$2 and s.project_id=$3 and old.captured_at<=c.captured_at-interval '30 days') where c.session_id=$1 group by c.id order by c.id`,
          [id(t.key + '-followup'), t.org, source.project_id],
        )
      ).rows;
      assert.equal(checks.length, 4);
      assert.equal(checks.filter((c) => c.n === 1).length, 3);
      assert.equal(checks.filter((c) => c.n === 0).length, 1);
      result.push({
        organization: source.org_name,
        sessionId: id(t.key + '-followup'),
        matchingExamples: 3,
        newTreeExamples: 1,
      });
    }
    await db.query(apply ? 'COMMIT' : 'ROLLBACK');
    return {
      batch,
      committed: apply,
      additionalSessions: 4,
      additionalCaptures: 14,
      additionalTrees: 6,
      examples: result,
    };
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
module.exports = { seed };
if (require.main === module) {
  const pool = require('../../dist/domain/router').createDomainPool();
  seed(pool, process.argv.includes('--apply'))
    .then((r) => console.log(JSON.stringify(r)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
