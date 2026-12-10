// Dev-only negative examples. Default is a rollback rehearsal; never alters source captures.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const batch = 'synthetic-matching-distractors-20261210-v1';
const id = (key) => {
  const h = createHash('sha256')
    .update(batch + key)
    .digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(
    17,
    20,
  )}-${h.slice(20, 32)}`;
};
async function seed(pool, images, apply = false) {
  assert(images.length >= 2 && images.every((u) => /^https:\/\//.test(u)));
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
    await db.query("SET LOCAL lock_timeout='3s'");
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [
      batch,
    ]);
    assert.equal(
      (
        await db.query(
          "select 1 from treetracker.capture where attributes->>'fixture_batch'=$1 limit 1",
          [batch],
        )
      ).rowCount,
      0,
      'Batch already exists; do not overwrite',
    );
    const targets = (
      await db.query(
        `select c.id target_id,b.id baseline_id,c.session_id target_session,b.session_id baseline_session,c.planting_organization_id org from treetracker.capture c join treetracker.capture b on b.attributes->>'fixture_batch'=c.attributes->>'fixture_batch' and b.attributes->>'source_capture_id'=c.attributes->>'source_capture_id' and b.grower_account_id=c.grower_account_id and b.attributes->>'observation'='baseline' where c.attributes->>'fixture_batch'='synthetic-annual-matching-20261209-v1' and c.attributes->>'observation'='annual_revisit' and c.tree_id is null and c.status='active' and c.planting_organization_id=any($1::uuid[]) order by c.session_id,c.captured_at,c.id`,
        [
          [
            'a7030f40-e681-4c86-9bbb-0d3a538b67d7',
            'ae7faf5d-46e2-4944-a6f9-5e65986b2e03',
          ],
        ],
      )
    ).rows;
    assert(targets.length > 0 && targets.length <= 240);
    const sessions = new Map();
    let index = 0;
    const pairs = [];
    for (const t of targets) {
      const session = id('session' + t.baseline_session),
        segment = id('segment' + t.baseline_session);
      if (!sessions.has(session)) {
        await db.query(
          `insert into field_data.session select (jsonb_populate_record(null::field_data.session,to_jsonb(s)||jsonb_build_object('id',$2::text,'bulk_pack_file_name',$3::text))).* from field_data.session s where id=$1`,
          [t.baseline_session, session, batch],
        );
        sessions.set(session, segment);
      }
      const capture = id('capture' + t.target_id),
        tree = id('tree' + t.target_id),
        ref = -812100000000 - index;
      const original = (
        await db.query(
          'select image_url from treetracker.capture where id=$1',
          [t.target_id],
        )
      ).rows[0];
      const photo =
        images.find(
          (u, i) => u !== original.image_url && i === index % images.length,
        ) || images.find((u) => u !== original.image_url);
      assert(photo);
      const geo = (
        await db.query(
          `select ST_Y(p::geometry) lat,ST_X(p::geometry) lon from (select ST_Project(estimated_geographic_location,4.2+($2::int%7)*0.1,($2::int%12)*pi()/6) p from treetracker.capture where id=$1) x`,
          [t.target_id, index],
        )
      ).rows[0];
      const metadata = {
        synthetic: true,
        fixture_batch: batch,
        expected_match: false,
        target_capture_id: t.target_id,
        source_capture_id: t.baseline_id,
      };
      const overrides = {
        id: capture,
        reference_id: ref,
        image_url: photo,
        lat: geo.lat,
        lon: geo.lon,
        note: 'Synthetic nearby nonmatching observation / ' + batch,
        session_id: session,
        session_segment_id: null,
        extra_attributes: metadata,
        bulk_pack_file_name: batch,
      };
      await db.query(
        `insert into field_data.raw_capture select (jsonb_populate_record(null::field_data.raw_capture,to_jsonb(r)||$2::jsonb)).* from field_data.raw_capture r where id=$1`,
        [t.baseline_id, JSON.stringify(overrides)],
      );
      delete overrides.extra_attributes;
      delete overrides.session_segment_id;
      delete overrides.bulk_pack_file_name;
      Object.assign(overrides, { tree_id: null, attributes: metadata });
      await db.query(
        `insert into treetracker.capture select (jsonb_populate_record(null::treetracker.capture,to_jsonb(c)||$2::jsonb||jsonb_build_object('estimated_geographic_location',ST_SetSRID(ST_MakePoint($3,$4),4326)::geography,'estimated_geometric_location',ST_SetSRID(ST_MakePoint($3,$4),4326)))).* from treetracker.capture c where id=$1`,
        [t.baseline_id, JSON.stringify(overrides), geo.lon, geo.lat],
      );
      await db.query(
        `insert into treetracker.tree(id,latest_capture_id,image_url,lat,lon,estimated_geographic_location,estimated_geometric_location,created_at,updated_at,attributes) select $2,id,image_url,lat,lon,estimated_geographic_location,estimated_geometric_location,captured_at,updated_at,attributes from treetracker.capture where id=$1`,
        [capture, tree],
      );
      await db.query('update treetracker.capture set tree_id=$2 where id=$1', [
        capture,
        tree,
      ]);
      pairs.push({
        target: t.target_id,
        capture,
        tree,
        sessionId: t.target_session,
        org: t.org,
      });
      index++;
      if (index % 30 === 0)
        console.log(
          `Prepared ${index}/${targets.length} distractors (${
            apply ? 'apply' : 'rehearsal'
          })`,
        );
    }
    for (const [session, segment] of sessions) {
      await db.query(
        `insert into field_data.session_segment(id,session_id,starts_at,ends_at,processed_at,created_at,convex_hull) select $2,$1,min(captured_at),max(captured_at),max(created_at),max(created_at),ST_ConvexHull(ST_Collect(estimated_geometric_location)) from treetracker.capture where session_id=$1`,
        [session, segment],
      );
      await db.query(
        'update field_data.raw_capture set session_segment_id=$2 where session_id=$1',
        [session, segment],
      );
    }
    const approvals = pairs.map((p) => ({
      id: id('approval' + p.capture),
      request: id('approval-request' + p.capture),
      capture: p.capture,
      hash: createHash('sha256')
        .update(batch + p.capture)
        .digest('hex'),
    }));
    await db.query(
      `insert into field_data.capture_verification(id,request_id,request_hash,capture_id,organization_id,reviewer_id,decision,annotations,previous_updated_at,created_at)
      select a.id,a.request,a.hash,c.id,c.planting_organization_id,$2,'approved',jsonb_build_object('synthetic',true,'fixture_batch',$3::text,'actor','synthetic fixture generator'),r.created_at,c.updated_at
      from jsonb_to_recordset($1::jsonb) a(id uuid,request uuid,capture uuid,hash text) join treetracker.capture c on c.id=a.capture join field_data.raw_capture r on r.id=c.id`,
      [JSON.stringify(approvals), id('synthetic-reviewer'), batch],
    );
    const checks = (
      await db.query(
        `select c.id,ST_Distance(c.estimated_geographic_location,d.estimated_geographic_location) distance,(d.captured_at+interval '30 days'<=c.captured_at and d.captured_at<c.captured_at) dates,c.image_url<>d.image_url photos,s.project_id=ds.project_id project,c.planting_organization_id=d.planting_organization_id org,c.tree_id is null unmatched from treetracker.capture d join treetracker.capture c on c.id=(d.attributes->>'target_capture_id')::uuid join field_data.session s on s.id=c.session_id join field_data.session ds on ds.id=d.session_id where d.attributes->>'fixture_batch'=$1`,
        [batch],
      )
    ).rows;
    assert.equal(checks.length, targets.length);
    assert(
      checks.every(
        (c) =>
          c.distance >= 4.19 &&
          c.distance <= 4.81 &&
          c.dates &&
          c.photos &&
          c.project &&
          c.org &&
          c.unmatched,
      ),
    );
    await db.query(apply ? 'COMMIT' : 'ROLLBACK');
    return {
      batch,
      applied: apply,
      captures: targets.length,
      trees: targets.length,
      newBaselineSessions: sessions.size,
      sourceSessions: [...new Set(pairs.map((p) => p.sessionId))],
      distanceMetres: [
        Math.min(...checks.map((c) => +c.distance)),
        Math.max(...checks.map((c) => +c.distance)),
      ],
    };
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
module.exports = { seed };
