// Explicit dev-only clones for annual matching. Defaults to a rollback rehearsal.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const batch = 'synthetic-annual-matching-20261209-v1';
const targets = [
  {
    key: 'esea',
    org: 'a7030f40-e681-4c86-9bbb-0d3a538b67d7',
    sourceBatch: 'synthetic-sessions-20261208-v1',
    region: 'Morogoro',
  },
  {
    key: 'fcc',
    org: 'ae7faf5d-46e2-4944-a6f9-5e65986b2e03',
    sourceBatch: 'synthetic-fcc-sessions-20261208-v1',
    region: 'Tanga',
  },
];
const hash = (key) =>
  createHash('sha256')
    .update(batch + ':' + key)
    .digest();
function id(key) {
  const h = hash(key).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(
    17,
    20,
  )}-${h.slice(20, 32)}`;
}
async function seed(pool, apply = false) {
  const db = await pool.connect();
  try {
    const identity = (
      await db.query(
        'select current_database() db,inet_server_addr()::text server',
      )
    ).rows[0];
    assert.equal(identity.db, 'treetracker');
    assert.equal(
      identity.server,
      '64.227.49.124/32',
      'Only verified dev is allowed',
    );
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='3s'");
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [
      batch,
    ]);
    const records = [],
      sessionIds = [],
      growerIds = [],
      treeIds = [],
      provenance = [],
      sourceRows = [];
    for (const [orgIndex, t] of targets.entries()) {
      const org = (
        await db.query(
          "select org_name from stakeholder.stakeholder where id=$1 and active and lower(type)='organization'",
          [t.org],
        )
      ).rows[0];
      assert(org, 'Expected active organization missing');
      const project = id(t.key + '-project');
      assert.equal(
        (
          await db.query('select 1 from stakeholder.project where id=$1', [
            project,
          ])
        ).rowCount,
        0,
        'Fixture batch already exists; do not overwrite later edits',
      );
      const templates = (
        await db.query(
          `WITH eligible AS (
    SELECT s.id,s.start_time,s.originating_wallet_registration_id,w.grower_account_id,count(c.id)::int n,min(c.captured_at) first_at,max(c.captured_at) last_at
    FROM field_data.session s JOIN field_data.wallet_registration w ON w.id=s.originating_wallet_registration_id
    JOIN treetracker.capture c ON c.session_id=s.id AND c.status='active'
    WHERE s.organization_id=$1::text AND c.planting_organization_id=$1::uuid AND c.attributes->>'fixture_batch'=$2
    GROUP BY s.id,w.grower_account_id HAVING count(c.id) BETWEEN 20 AND 100
      AND max(c.captured_at)-min(c.captured_at)<=interval '4 hours'
   ), chosen AS(SELECT DISTINCT ON(grower_account_id) * FROM eligible ORDER BY grower_account_id,first_at,id)
   SELECT * FROM chosen ORDER BY grower_account_id LIMIT 4`,
          [t.org, t.sourceBatch],
        )
      ).rows;
      assert.equal(templates.length, 4, 'Need four coherent existing sessions');
      await db.query(
        `insert into stakeholder.project(id,organization_id,code,name,description,starts_on,country,region,target_trees,target_captures,created_at,updated_at) values($1,$2,$3,'Demo · Annual matching survey',$4,'2025-11-01','Tanzania',$5,120,240,'2025-11-01','2025-11-01')`,
        [
          project,
          t.org,
          'DEMO-ANNUAL-MATCH-' + t.key.toUpperCase(),
          'Synthetic copies of four existing session routes; 2025 baseline and 2026 revisit / ' +
            batch,
          t.region + ' (synthetic demonstration)',
        ],
      );
      for (const [g, template] of templates.entries()) {
        const source = (
          await db.query(
            "select id,image_url,lat,lon,captured_at from treetracker.capture where session_id=$1 and status='active' order by captured_at,id",
            [template.id],
          )
        ).rows;
        assert.equal(
          source.length,
          30,
          'Expected existing 30-capture demo session',
        );
        assert.equal(
          new Set(source.map((c) => c.lat + ',' + c.lon)).size,
          30,
          'Source route must have distinct locations',
        );
        sourceRows.push(...source);
        const prefix = t.key + '-grower-' + g,
          grower = id(prefix),
          device = id(prefix + '-device'),
          wallet = id(prefix + '-wallet');
        growerIds.push(grower);
        await db.query(
          `insert into treetracker.grower_account(id,wallet,organization_id,first_name,last_name,image_url,email,first_registration_at,created_at,updated_at,lat,lon,about) values($1,$2,$3,$4,$5,$6,$7,'2025-11-01','2025-11-01','2025-11-01',$8,$9,$10)`,
          [
            grower,
            batch + ':' + prefix,
            t.org,
            'Matching ' + (g + 1),
            'Demo ' + t.key.toUpperCase(),
            source[0].image_url,
            `annual-matching-${g + 1}.${t.key}@example.invalid`,
            source[0].lat,
            source[0].lon,
            'Fictional annual matching test grower / ' + batch,
          ],
        );
        await db.query(
          "insert into treetracker.grower_account_org(id,grower_account_id,organization_id,created_at,updated_at) values($1,$2,$3,'2025-11-01','2025-11-01')",
          [id(prefix + '-member'), grower, t.org],
        );
        await db.query(
          "insert into stakeholder.project_grower(project_id,grower_account_id,joined_at) values($1,$2,'2025-11-02')",
          [project, grower],
        );
        await db.query(
          `insert into field_data.device_configuration(id,device_identifier,brand,model,device,serial,hardware,manufacturer,app_build,app_version,os_version,sdk_version,logged_at,bulk_pack_file_name) values($1,$2,'Synthetic','Annual matching fixture','Demo',$2,'Demo','Synthetic','fixture','synthetic','13','33','2025-11-01',$3)`,
          [device, batch + ':' + prefix, batch],
        );
        await db.query(
          `insert into field_data.wallet_registration(id,wallet,user_photo_url,grower_account_id,first_name,last_name,lat,lon,registered_at) values($1,$2,$3,$4,$5,$6,$7,$8,'2025-11-01')`,
          [
            wallet,
            batch + ':' + prefix,
            source[0].image_url,
            grower,
            'Matching ' + (g + 1),
            'Demo ' + t.key.toUpperCase(),
            source[0].lat,
            source[0].lon,
          ],
        );
        for (let round = 0; round < 2; round++) {
          const session = id(prefix + '-session-' + round),
            segment = id(prefix + '-segment-' + round),
            start = new Date(Date.UTC(2025 + round, 11, 7, 5 + g)),
            duration =
              Date.parse(source.at(-1).captured_at) -
              Date.parse(source[0].captured_at) +
              120000,
            ends = new Date(+start + duration),
            upload = new Date(+ends + 90 * 60000),
            review = new Date(+upload + 3600000);
          sessionIds.push(session);
          await db.query(
            `insert into field_data.session(id,device_configuration_id,originating_wallet_registration_id,target_wallet,organization,organization_id,project_id,start_time,created_at,processed_at,re_tracking,bulk_pack_file_name) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11)`,
            [
              session,
              device,
              wallet,
              batch + ':' + prefix,
              org.org_name,
              t.org,
              project,
              start,
              upload,
              Boolean(round),
              batch,
            ],
          );
          for (const [n, c] of source.entries()) {
            const random = hash(prefix + '-offset-' + n),
              distance = 1 + (2 * random.readUInt32BE(0)) / 0xffffffff,
              bearing = (2 * Math.PI * random.readUInt32BE(4)) / 0xffffffff;
            const captured = new Date(
              +start +
                Date.parse(c.captured_at) -
                Date.parse(source[0].captured_at) +
                60000,
            );
            const row = {
              id: id(prefix + '-capture-' + round + '-' + n),
              reference_id:
                -812090000000 -
                orgIndex * 1000000 -
                g * 10000 -
                round * 1000 -
                n,
              image_url: c.image_url,
              base_lat: c.lat,
              base_lon: c.lon,
              offset_m: round ? distance : 0,
              bearing,
              session_id: session,
              segment_id: segment,
              grower_account_id: grower,
              device_id: device,
              organization_id: t.org,
              project_id: project,
              captured_at: captured.toISOString(),
              uploaded_at: upload.toISOString(),
              reviewed_at: review.toISOString(),
              tree_id: round ? null : id(prefix + '-tree-' + n),
              metadata: {
                synthetic: true,
                fixture_batch: batch,
                source_session_id: template.id,
                source_capture_id: c.id,
                observation: round ? 'annual_revisit' : 'baseline',
                intended_offset_m: round ? distance : 0,
              },
              note: `Synthetic ${
                round ? 'annual revisit (1–3m offset)' : 'baseline'
              } / ${batch}`,
            };
            records.push(row);
            if (!round) treeIds.push(row.tree_id);
          }
          provenance.push({
            organization: org.org_name,
            grower: 'Matching ' + (g + 1) + ' Demo ' + t.key.toUpperCase(),
            sourceSessionId: template.id,
            sessionId: session,
            phase: round ? 'annual_revisit' : 'baseline',
            captures: source.length,
          });
        }
      }
    }
    const input = `jsonb_to_recordset($1::jsonb) r(id uuid,reference_id bigint,image_url text,base_lat numeric,base_lon numeric,offset_m float8,bearing float8,session_id uuid,segment_id uuid,grower_account_id uuid,device_id uuid,organization_id uuid,project_id uuid,captured_at timestamptz,uploaded_at timestamptz,reviewed_at timestamptz,tree_id uuid,metadata jsonb,note text)`;
    const json = JSON.stringify(records);
    await db.query(
      `insert into field_data.raw_capture(id,reference_id,image_url,lat,lon,gps_accuracy,note,status,captured_at,created_at,updated_at,session_id,extra_attributes,bulk_pack_file_name)
 select id,reference_id,image_url,ST_Y(point::geometry),ST_X(point::geometry),4,note,'approved',captured_at,uploaded_at,reviewed_at,session_id,metadata,$2
 from ${input} cross join lateral(select ST_Project(ST_SetSRID(ST_MakePoint(base_lon::float8,base_lat::float8),4326)::geography,offset_m,bearing) point) geo`,
      [json, batch],
    );
    await db.query(
      `insert into treetracker.capture(id,reference_id,image_url,lat,lon,gps_accuracy,note,attributes,estimated_geographic_location,estimated_geometric_location,device_configuration_id,session_id,grower_account_id,planting_organization_id,captured_at,created_at,updated_at)
 select r.id,r.reference_id,c.image_url,c.lat,c.lon,4,c.note,c.extra_attributes,ST_SetSRID(ST_MakePoint(c.lon::float8,c.lat::float8),4326)::geography,ST_SetSRID(ST_MakePoint(c.lon::float8,c.lat::float8),4326),r.device_id,r.session_id,r.grower_account_id,r.organization_id,r.captured_at,r.reviewed_at,r.reviewed_at from ${input} join field_data.raw_capture c on c.id=r.id`,
      [json],
    );
    await db.query(
      `insert into treetracker.tree(id,latest_capture_id,image_url,lat,lon,estimated_geographic_location,estimated_geometric_location,created_at,updated_at,attributes) select r.tree_id,c.id,c.image_url,c.lat,c.lon,c.estimated_geographic_location,c.estimated_geometric_location,c.captured_at,c.updated_at,c.attributes from ${input} join treetracker.capture c on c.id=r.id where r.tree_id is not null`,
      [json],
    );
    await db.query(
      `update treetracker.capture c set tree_id=r.tree_id from ${input} where c.id=r.id and r.tree_id is not null`,
      [json],
    );
    const audits = records.map((record) => ({
      id: id('audit-' + record.id),
      request_id: id('request-' + record.id),
      hash: hash(record.id).toString('hex'),
      capture_id: record.id,
      organization_id: record.organization_id,
      uploaded_at: record.uploaded_at,
      reviewed_at: record.reviewed_at,
    }));
    await db.query(
      `insert into field_data.capture_verification(id,request_id,request_hash,capture_id,organization_id,reviewer_id,decision,annotations,previous_updated_at,created_at)
 select id,request_id,hash,capture_id,organization_id,$2,'approved',jsonb_build_object('synthetic',true,'fixture_batch',$3::text,'actor','synthetic fixture generator'),uploaded_at,reviewed_at
 from jsonb_to_recordset($1::jsonb) a(id uuid,request_id uuid,hash text,capture_id uuid,organization_id uuid,uploaded_at timestamptz,reviewed_at timestamptz)`,
      [JSON.stringify(audits), id('synthetic-reviewer'), batch],
    );
    for (const session of sessionIds) {
      const r = records.find((c) => c.session_id === session),
        rows = records.filter((c) => c.session_id === session),
        end = rows.at(-1).captured_at;
      await db.query(
        `insert into field_data.session_segment(id,session_id,starts_at,ends_at,processed_at,created_at,convex_hull) select $2,$1,s.start_time,$3,$4,$4,ST_ConvexHull(ST_Collect(c.estimated_geometric_location)) from field_data.session s join treetracker.capture c on c.session_id=s.id where s.id=$1 group by s.id`,
        [session, r.segment_id, end, r.uploaded_at],
      );
      await db.query(
        'update field_data.raw_capture set session_segment_id=$2 where session_id=$1',
        [session, r.segment_id],
      );
    }
    const ids = records.map((r) => r.id),
      baselineIds = records.filter((r) => r.tree_id).map((r) => r.id);
    const pairs = (
      await db.query(
        `select a.id,ST_Distance(a.estimated_geographic_location,b.estimated_geographic_location) distance_m,(b.captured_at=a.captured_at+interval '1 year') annual from treetracker.capture a join treetracker.capture b on b.attributes->>'source_capture_id'=a.attributes->>'source_capture_id' and b.grower_account_id=a.grower_account_id and b.attributes->>'fixture_batch'=$2 and b.tree_id is null where a.id=any($1::uuid[])`,
        [baselineIds, batch],
      )
    ).rows;
    assert.equal(pairs.length, 240);
    assert(
      pairs.every(
        (p) =>
          p.annual &&
          Number(p.distance_m) >= 1 - 0.00001 &&
          Number(p.distance_m) <= 3 + 0.00001,
      ),
    );
    const eligible = (
      await db.query(
        `select c.id,count(t.id)::int n from treetracker.capture c join field_data.session s on s.id=c.session_id left join treetracker.tree t on t.id=any($2::uuid[]) and ST_DWithin(c.estimated_geographic_location,t.estimated_geographic_location,6) and exists(select 1 from treetracker.capture h join field_data.session hs on hs.id=h.session_id where h.tree_id=t.id and h.planting_organization_id=c.planting_organization_id and hs.project_id=s.project_id and h.captured_at+interval '30 days'<=c.captured_at) where c.id=any($1::uuid[]) and c.tree_id is null group by c.id`,
        [ids, treeIds],
      )
    ).rows;
    assert.equal(eligible.length, 240);
    assert(
      eligible.every((r) => r.n === 1),
      'Every annual capture must have exactly one expected nearby baseline tree',
    );
    assert.equal(
      (
        await db.query(
          `select 1 from field_data.raw_capture r join field_data.session_segment seg on seg.id=r.session_segment_id join field_data.wallet_registration w on w.id=(select originating_wallet_registration_id from field_data.session where id=r.session_id) where r.id=any($1::uuid[]) and (r.captured_at<seg.starts_at or r.captured_at>seg.ends_at or r.created_at<r.captured_at or w.registered_at>r.captured_at or not ST_Covers(seg.convex_hull,ST_SetSRID(ST_MakePoint(r.lon::float8,r.lat::float8),4326)))`,
          [ids],
        )
      ).rowCount,
      0,
      'Inconsistent timing, registration or hull',
    );
    const originals = (
      await db.query(
        'select id,image_url,lat,lon,captured_at from treetracker.capture where id=any($1::uuid[]) order by id',
        [sourceRows.map((r) => r.id)],
      )
    ).rows;
    assert.deepEqual(
      originals,
      sourceRows.sort((a, b) => a.id.localeCompare(b.id)),
    );
    const offsets = pairs.map((p) => Number(p.distance_m));
    const result = {
      batch,
      committed: apply,
      projects: 2,
      growers: 8,
      sessions: 16,
      captures: 480,
      baselineTrees: 240,
      unmatchedAnnualCaptures: 240,
      offsetMinMetres: Math.min(...offsets),
      offsetMaxMetres: Math.max(...offsets),
      baselineDate: '2025-12-07',
      revisitDate: '2026-12-07',
      examples: provenance,
    };
    await db.query(apply ? 'COMMIT' : 'ROLLBACK');
    return result;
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
