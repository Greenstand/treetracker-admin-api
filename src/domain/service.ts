import { effectiveSpecies } from './speciesChoices';
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import {
  DomainError,
  uuid,
  speciesNames,
  text,
  paging,
  projectValues,
  imageUrl,
} from './validation';
type Query = Record<string, unknown>;
export class AdminDomainService {
  constructor(public pool: Pool) {}
  async organization(
    request: KeycloakRequest,
    requested?: unknown,
    required = false,
  ): Promise<string | null> {
    const user = request.user;
    if (!user) throw new DomainError(401, 'Sign in is required');
    const platform = user.policy.policies.some(
      (p) => p.name === 'greenstand-admin',
    );
    let assigned: string | null = null;
    if (!platform) {
      if (
        !user.policy.policies.some((p) =>
          ['org', 'org-admin-saas'].includes(p.name),
        )
      )
        throw new DomainError(403, 'Organization access is required');
      const id = user.policy.organization?.id;
      if (!Number.isSafeInteger(id))
        throw new DomainError(
          403,
          'Approved organization membership is required',
        );
      const result = await this.pool.query(
        "SELECT id FROM stakeholder.stakeholder WHERE entity_id=$1 AND lower(type)='organization' AND active IS TRUE",
        [id],
      );
      if (result.rows.length !== 1)
        throw new DomainError(
          403,
          'Organization membership could not be resolved',
        );
      assigned = result.rows[0].id;
    }
    const selected = requested ? uuid(requested, 'Organization') : assigned;
    if (!platform && selected !== assigned)
      throw new DomainError(403, 'Organization is outside your membership');
    if (required && !selected)
      throw new DomainError(400, 'Choose an organization');
    if (selected) {
      const result = await this.pool.query(
        "SELECT id FROM stakeholder.stakeholder WHERE id=$1 AND lower(type)='organization' AND active IS TRUE",
        [selected],
      );
      if (!result.rowCount)
        throw new DomainError(404, 'Active organization not found');
    }
    return selected;
  }
  async organizations(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId);
    const includeInactive =
      query.includeInactive === true || query.includeInactive === 'true';
    if (
      includeInactive &&
      !request.user?.policy.policies.some((p) => p.name === 'greenstand-admin')
    )
      throw new DomainError(
        403,
        'Only platform administrators can inspect inactive organizations',
      );
    const { size, offset } = paging(query),
      search = (text(query.search, 'Search', false, 160) ?? '').toLowerCase();
    const sort =
      { name: 'o.org_name', created_at: 'o.created_at', email: 'o.email' }[
        String(query.sort)
      ] ?? 'o.org_name';
    const direction = query.direction === 'desc' ? 'DESC' : 'ASC';
    const result = await this.pool.query(
      `SELECT o.id,o.entity_id AS keycloak_organization_id,o.org_name AS name,
      o.email,o.phone,o.website,o.logo_url,o.active,o.updated_at::text AS updated_at,o.created_at,
      (SELECT count(*) FROM stakeholder.project p WHERE p.organization_id=o.id) AS project_count
      FROM stakeholder.stakeholder o WHERE lower(o.type)='organization' AND ($1::uuid IS NULL OR o.id=$1)
      AND ($5::boolean OR o.active IS TRUE)
      AND ($2='' OR strpos(lower(concat_ws(' ',o.org_name,o.email,o.phone)),$2)>0)
      ORDER BY ${sort} ${direction} NULLS LAST,o.id LIMIT $3 OFFSET $4`,
      [scope, search, size + 1, offset, includeInactive],
    );
    return this.page(result.rows, size);
  }
  async saveOrganization(id: string | undefined, body: Query) {
    const values = [
      text(body.name, 'Organization name', true, 200),
      text(body.email, 'Email', false, 254),
      text(body.phone, 'Phone', false, 80),
      text(body.website, 'Website', false, 2048),
      imageUrl(body.logo_url),
    ];
    if (values[1] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(values[1])))
      throw new DomainError(400, 'Enter a valid email');
    if (values[3]) {
      try {
        if (!['http:', 'https:'].includes(new URL(String(values[3])).protocol))
          throw new Error();
      } catch {
        throw new DomainError(400, 'Enter a valid website URL');
      }
    }
    const result = id
      ? await this.pool.query(
          `UPDATE stakeholder.stakeholder SET org_name=$1,email=$2,phone=$3,website=$4,
        logo_url=$5,updated_at=clock_timestamp() WHERE id=$6 AND lower(type)='organization'
        AND updated_at IS NOT DISTINCT FROM $7::timestamptz RETURNING id`,
          [...values, uuid(id), this.version(body)],
        )
      : await this.pool.query(
          `INSERT INTO stakeholder.stakeholder
        (id,type,org_name,email,phone,website,logo_url,active,created_at,updated_at)
        VALUES($6,'organization',$1,$2,$3,$4,$5,true,now(),now()) RETURNING id`,
          [...values, randomUUID()],
        );
    if (!result.rowCount)
      throw new DomainError(
        409,
        'Organization changed. Refresh before saving.',
      );
    return result.rows[0];
  }
  async projects(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId);
    const { size, offset } = paging(query),
      search = (text(query.search, 'Search', false, 160) ?? '').toLowerCase();
    const sort =
      {
        name: 'p.name',
        code: 'p.code',
        country: 'p.country',
        organization_name: 'o.org_name',
        status: 'p.status',
        target_trees: 'p.target_trees',
        target_captures: 'p.target_captures',
      }[String(query.sort)] ?? 'p.name';
    const direction = query.direction === 'desc' ? 'DESC' : 'ASC';
    const result = await this.pool.query(
      `SELECT p.*,p.updated_at::text AS updated_at,o.org_name AS organization_name,o.logo_url AS organization_logo_url,
      (SELECT count(*) FROM stakeholder.project_grower pg WHERE pg.project_id=p.id AND pg.left_at IS NULL) AS growers
      FROM stakeholder.project p JOIN stakeholder.stakeholder o ON o.id=p.organization_id
      WHERE ($1::uuid IS NULL OR p.organization_id=$1)
      AND ($2='' OR strpos(lower(concat_ws(' ',p.name,p.code,p.country,o.org_name)),$2)>0)
      ORDER BY ${sort} ${direction} NULLS LAST,p.id LIMIT $3 OFFSET $4`,
      [scope, search, size + 1, offset],
    );
    return this.page(result.rows, size);
  }
  async saveProject(
    request: KeycloakRequest,
    id: string | undefined,
    body: Query,
  ) {
    const organization = await this.organization(
        request,
        body.organization_id,
        true,
      ),
      values = projectValues(body);
    await this.requirePermission(request, organization, 'manage_projects');
    const result = id
      ? await this.pool.query(
          `UPDATE stakeholder.project SET name=$1,code=$2,status=$3,description=$4,country=$5,
        region=$6,starts_on=$7,ends_on=$8,target_trees=$9,target_captures=$10,logo_url=$11,hero_image_url=$12,
        updated_at=clock_timestamp() WHERE id=$13 AND organization_id=$14 AND updated_at IS NOT DISTINCT FROM $15::timestamptz RETURNING *`,
          [...values, uuid(id), organization, this.version(body)],
        )
      : await this.pool.query(
          `WITH new_project AS (
        INSERT INTO stakeholder.project
        (name,code,status,description,country,region,starts_on,ends_on,target_trees,target_captures,logo_url,hero_image_url,id,organization_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *
        ), species_scope AS (
          INSERT INTO herbarium.species_selection_scope(organization_id,project_id)
          SELECT organization_id,id FROM new_project RETURNING project_id
        ) SELECT p.* FROM new_project p JOIN species_scope s ON s.project_id=p.id`,
          [...values, randomUUID(), organization],
        );
    if (!result.rowCount)
      throw new DomainError(
        409,
        'Project changed or is outside this organization. Refresh before saving.',
      );
    return result.rows[0];
  }
  async sessions(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId);
    const { size, offset } = paging(query),
      search = (text(query.search, 'Search', false, 160) ?? '').toLowerCase();
    const sort =
      {
        start_time: 's.start_time',
        grower_name: 'g.first_name',
        organization_name: 'o.org_name',
        capture_count: 'm.capture_count',
        duration_minutes: 'm.duration_minutes',
        area_sq_m: 'a.area_sq_m',
      }[String(query.sort)] ?? 's.created_at';
    const direction = query.direction === 'asc' ? 'ASC' : 'DESC';
    const result = await this.pool.query(
      `SELECT s.id,s.project_id,s.start_time,s.created_at AS uploaded_at,s.processed_at,
      o.id AS organization_id,
      CASE WHEN nullif(btrim(s.organization_id),'') IS NULL THEN 'Unassigned'
        WHEN o.id IS NULL THEN 'Unresolved organization' ELSE o.org_name END AS organization_name,
      p.name AS project_name,g.id AS grower_account_id,
      nullif(trim(concat_ws(' ',g.first_name,g.last_name)),'') AS grower_name,
      m.*,a.area_sq_m,a.area_sq_m/4046.8564224 AS area_acres,
      CASE WHEN m.capture_count=0 THEN 'No captures' WHEN m.unknown>0 THEN 'Review unavailable' WHEN m.pending=0 THEN 'Reviewed' ELSE 'Awaiting review' END AS review_status
      FROM field_data.session s LEFT JOIN stakeholder.stakeholder o ON lower(o.type)='organization'
        AND (o.id::text=s.organization_id OR o.entity_id::text=s.organization_id)
      LEFT JOIN stakeholder.project p ON p.id=s.project_id AND (o.id IS NULL OR p.organization_id=o.id)
      LEFT JOIN field_data.wallet_registration w ON w.id=s.originating_wallet_registration_id
      LEFT JOIN treetracker.grower_account g ON g.id=w.grower_account_id
      CROSS JOIN LATERAL(SELECT count(*) AS capture_count,
        count(*) FILTER(WHERE status='approved') AS approved,count(*) FILTER(WHERE status='rejected') AS rejected,
        count(*) FILTER(WHERE status NOT IN('approved','rejected')) AS pending,count(*) FILTER(WHERE status IS NULL) AS unknown,
        min(captured_at) AS first_capture,max(captured_at) AS last_capture,
        extract(epoch FROM max(captured_at)-min(captured_at))/60 AS duration_minutes
        FROM (
        SELECT r.id,r.status,r.captured_at FROM field_data.raw_capture r WHERE r.session_id=s.id
        UNION ALL SELECT c.id,NULL::text AS status,c.captured_at FROM treetracker.capture c
          WHERE c.session_id=s.id AND c.status='active'
          AND (c.planting_organization_id IS NULL OR c.planting_organization_id=o.id)
          AND NOT EXISTS(SELECT 1 FROM field_data.raw_capture r WHERE r.id=c.id)
      ) captures) m
      CROSS JOIN LATERAL(SELECT nullif(public.ST_Area(public.ST_Union(
        public.ST_CollectionExtract(public.ST_MakeValid(convex_hull),3))::public.geography),0) AS area_sq_m
        FROM field_data.session_segment WHERE session_id=s.id) a
      WHERE ($1::uuid IS NULL OR o.id=$1)
        AND ($5::uuid IS NULL OR g.id=$5)
        AND ($6::uuid IS NULL OR s.id=$6)
        AND ($2='' OR strpos(lower(concat_ws(' ',g.first_name,g.last_name,o.org_name,p.name,s.id::text)),$2)>0)
      ORDER BY ${sort} ${direction} NULLS LAST,s.id LIMIT $3 OFFSET $4`,
      [
        scope,
        search,
        size + 1,
        offset,
        query.growerId ? uuid(query.growerId, 'Grower') : null,
        query.sessionId ? uuid(query.sessionId, 'Session') : null,
      ],
    );
    return this.page(result.rows, size);
  }
  async growers(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId);
    const { size, offset } = paging(query);
    const search = (
      text(query.search, 'Search', false, 160) ?? ''
    ).toLowerCase();
    const sort =
      {
        name: 'g.first_name',
        organization_name: 'o.org_name',
        registered_at: 'COALESCE(g.first_registration_at,g.created_at)',
        status: 'g.status',
      }[String(query.sort)] ?? 'g.created_at';
    const direction = query.direction === 'asc' ? 'ASC' : 'DESC';
    const result = await this.pool.query(
      `WITH chosen AS MATERIALIZED (
      SELECT g.id,g.first_name,g.last_name,g.phone,g.email,g.image_url,g.status,
        row_number() OVER (ORDER BY ${sort} ${direction} NULLS LAST,g.id) AS sort_position,
        COALESCE(g.first_registration_at,g.created_at) AS registered_at,o.org_name AS organization_name,
        CASE WHEN $1::uuid IS NULL THEN NULL WHEN EXISTS(SELECT 1 FROM treetracker.grower_account_org member WHERE member.grower_account_id=g.id AND member.organization_id=$1 AND member.status='active') THEN 'Organization membership' WHEN g.organization_id=$1 THEN 'Legacy primary association'
          WHEN EXISTS(SELECT 1 FROM stakeholder.project_grower a JOIN stakeholder.project ap ON ap.id=a.project_id
            WHERE a.grower_account_id=g.id AND ap.organization_id=$1 AND a.left_at IS NULL) THEN 'Project assignment'
          ELSE 'Session link' END AS association
      FROM treetracker.grower_account g LEFT JOIN stakeholder.stakeholder o ON o.id=COALESCE($1::uuid,g.organization_id)
      WHERE ($1::uuid IS NULL OR g.organization_id=$1
        OR EXISTS(SELECT 1 FROM treetracker.grower_account_org member WHERE member.grower_account_id=g.id AND member.organization_id=$1 AND member.status='active')
        OR EXISTS(SELECT 1 FROM stakeholder.project_grower pg JOIN stakeholder.project p ON p.id=pg.project_id
          WHERE pg.grower_account_id=g.id AND p.organization_id=$1 AND pg.left_at IS NULL)
        OR EXISTS(SELECT 1 FROM field_data.wallet_registration w JOIN field_data.session s ON s.originating_wallet_registration_id=w.id
          JOIN stakeholder.stakeholder so ON so.id=$1 AND (so.id::text=s.organization_id OR so.entity_id::text=s.organization_id)
          WHERE w.grower_account_id=g.id))
        AND ($2='' OR strpos(lower(concat_ws(' ',g.first_name,g.last_name,g.phone,g.email,g.wallet,o.org_name)),$2)>0)
      ORDER BY ${sort} ${direction} NULLS LAST,g.id LIMIT $3 OFFSET $4
    ) SELECT g.*,m.* FROM chosen g CROSS JOIN LATERAL (
      SELECT count(*) AS capture_count,count(*) FILTER(WHERE status='approved') AS approved,
        count(*) FILTER(WHERE status='rejected') AS rejected,
        count(*) FILTER(WHERE status IS NOT NULL AND status NOT IN('approved','rejected')) AS pending,
        count(*) FILTER(WHERE status IS NULL) AS review_unavailable
      FROM (
        SELECT r.id,r.status FROM field_data.raw_capture r JOIN field_data.session s ON s.id=r.session_id
          JOIN field_data.wallet_registration w ON w.id=s.originating_wallet_registration_id
          WHERE w.grower_account_id=g.id AND ($1::uuid IS NULL OR EXISTS(SELECT 1 FROM stakeholder.stakeholder o
            WHERE o.id=$1 AND (s.organization_id=o.id::text OR s.organization_id=o.entity_id::text)))
        UNION ALL SELECT c.id,NULL::text AS status FROM treetracker.capture c WHERE c.grower_account_id=g.id AND c.status='active'
          AND ($1::uuid IS NULL OR c.planting_organization_id=$1)
          AND NOT EXISTS(SELECT 1 FROM field_data.raw_capture r WHERE r.id=c.id)
      ) captures
    ) m ORDER BY g.sort_position`,
      [scope, search, size + 1, offset],
    );
    return this.page(result.rows, size);
  }
  async growerAccount(request: KeycloakRequest, id: string, query: Query = {}) {
    const scope = await this.organization(request, query.organizationId);
    const account = await this.pool.query(
      `SELECT g.id,g.first_name,g.last_name,g.email,g.phone,g.wallet,
      g.image_url,g.image_rotation,g.status,g.about,g.first_registration_at,g.created_at,g.updated_at::text AS updated_at,g.organization_id,g.lat,g.lon,
      o.org_name AS organization_name,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',org.id,'name',org.org_name) ORDER BY org.org_name) FROM stakeholder.stakeholder org
        WHERE ($2::uuid IS NULL OR org.id=$2) AND (org.id=g.organization_id OR EXISTS(SELECT 1 FROM treetracker.grower_account_org member WHERE member.grower_account_id=g.id AND member.organization_id=org.id AND member.status='active'))),'[]'::jsonb) AS organizations
      FROM treetracker.grower_account g LEFT JOIN stakeholder.stakeholder o ON o.id=COALESCE($2::uuid,g.organization_id)
      WHERE g.id=$1 AND ($2::uuid IS NULL OR g.organization_id=$2
        OR EXISTS(SELECT 1 FROM treetracker.grower_account_org member WHERE member.grower_account_id=g.id AND member.organization_id=$2 AND member.status='active')
        OR EXISTS(SELECT 1 FROM stakeholder.project_grower pg JOIN stakeholder.project p ON p.id=pg.project_id
          WHERE pg.grower_account_id=g.id AND p.organization_id=$2 AND pg.left_at IS NULL)
        OR EXISTS(SELECT 1 FROM field_data.wallet_registration w JOIN field_data.session s ON s.originating_wallet_registration_id=w.id
          JOIN stakeholder.stakeholder so ON so.id=$2 AND (so.id::text=s.organization_id OR so.entity_id::text=s.organization_id)
          WHERE w.grower_account_id=g.id))`,
      [uuid(id), scope],
    );
    if (!account.rowCount)
      throw new DomainError(404, 'Grower account not found');
    const projects = await this.pool.query(
      `SELECT p.id,p.name,p.code,p.country,p.status,
      o.org_name AS organization_name,pg.joined_at,pg.left_at,
      CASE WHEN pg.grower_account_id IS NOT NULL THEN 'Assigned' ELSE 'Session activity' END AS association
      FROM stakeholder.project p JOIN stakeholder.stakeholder o ON o.id=p.organization_id
      LEFT JOIN stakeholder.project_grower pg ON pg.project_id=p.id AND pg.grower_account_id=$1
      WHERE ($2::uuid IS NULL OR p.organization_id=$2) AND (pg.grower_account_id IS NOT NULL
        OR EXISTS(SELECT 1 FROM field_data.session s JOIN field_data.wallet_registration w ON w.id=s.originating_wallet_registration_id
          WHERE s.project_id=p.id AND w.grower_account_id=$1 AND (s.organization_id=o.id::text OR s.organization_id=o.entity_id::text)))
      ORDER BY p.name,p.id LIMIT 101`,
      [id, scope],
    );
    const app = await this.pool.query(
      `SELECT d.app_version,s.created_at AS last_upload_at
      FROM field_data.session s JOIN field_data.wallet_registration w ON w.id=s.originating_wallet_registration_id
      LEFT JOIN field_data.device_configuration d ON d.id=s.device_configuration_id
      WHERE w.grower_account_id=$1 AND ($2::uuid IS NULL OR EXISTS(SELECT 1 FROM stakeholder.stakeholder o
        WHERE o.id=$2 AND (s.organization_id=o.id::text OR s.organization_id=o.entity_id::text)))
      ORDER BY s.created_at DESC,s.id LIMIT 1`,
      [id, scope],
    );
    return {
      ...account.rows[0],
      ...app.rows[0],
      projects: projects.rows.slice(0, 100),
      projectsLimited: projects.rows.length > 100,
    };
  }
  async sessionMap(request: KeycloakRequest, id: string) {
    const scope = await this.organization(request);
    const session = await this.pool.query(
      `SELECT o.id AS organization_id FROM field_data.session s LEFT JOIN stakeholder.stakeholder o
       ON lower(o.type)='organization' AND (o.id::text=s.organization_id OR o.entity_id::text=s.organization_id)
       WHERE s.id=$1 AND ($2::uuid IS NULL OR o.id=$2)`,
      [uuid(id), scope],
    );
    if (!session.rowCount) throw new DomainError(404, 'Session not found');
    const result = await this.pool.query(
      `
      WITH segments AS (
        SELECT public.ST_ConvexHull(public.ST_Collect(public.ST_MakeValid(convex_hull))) AS geom
        FROM field_data.session_segment WHERE session_id=$1 AND convex_hull IS NOT NULL
      ), points AS (
        SELECT lat,lon FROM field_data.raw_capture WHERE session_id=$1
        UNION ALL SELECT lat,lon FROM treetracker.capture WHERE session_id=$1 AND status='active'
          AND (planting_organization_id IS NULL OR planting_organization_id=$2)
      ), fallback AS (
        SELECT public.ST_ConvexHull(public.ST_Collect(public.ST_SetSRID(public.ST_MakePoint(lon,lat),4326))) AS geom
        FROM points WHERE (SELECT geom IS NULL FROM segments)
          AND lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180
      ), boundary AS (
        SELECT COALESCE(s.geom,f.geom) AS geom,CASE WHEN s.geom IS NOT NULL THEN 'segments' ELSE 'captures' END AS source
        FROM segments s CROSS JOIN fallback f
      )
      SELECT source, public.ST_AsGeoJSON(public.ST_Force2D(geom),6)::json AS geometry
      FROM boundary`,
      [id, session.rows[0].organization_id],
    );
    return { ...result.rows[0], approximate: true };
  }
  async sessionDetail(request: KeycloakRequest, id: string) {
    const scope = await this.organization(request);
    const session = await this.pool.query(
      `SELECT s.id,o.id AS organization_id FROM field_data.session s LEFT JOIN stakeholder.stakeholder o
      ON lower(o.type)='organization' AND (o.id::text=s.organization_id OR o.entity_id::text=s.organization_id)
      WHERE s.id=$1 AND ($2::uuid IS NULL OR o.id=$2)`,
      [uuid(id), scope],
    );
    if (!session.rowCount) throw new DomainError(404, 'Session not found');
    const result = await this.pool.query(
      `SELECT * FROM (
        SELECT id,image_url,lat,lon,captured_at,status,rejection_reason FROM field_data.raw_capture WHERE session_id=$1
        UNION ALL SELECT c.id,c.image_url,c.lat,c.lon,c.captured_at,NULL::text,NULL::text
          FROM treetracker.capture c WHERE c.session_id=$1 AND c.status='active'
          AND (c.planting_organization_id IS NULL OR c.planting_organization_id=$2)
          AND NOT EXISTS(SELECT 1 FROM field_data.raw_capture r WHERE r.id=c.id)
      ) captures ORDER BY captured_at,id LIMIT 1001`,
      [id, session.rows[0].organization_id],
    );
    return {
      rows: result.rows.slice(0, 1000),
      limited: result.rows.length > 1000,
    };
  }
  async contracts(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId);
    await this.requirePermission(request, scope, 'view_contracts');
    const { size, offset } = paging(query),
      search = (text(query.search, 'Search', false, 160) ?? '').toLowerCase();
    const result = await this.pool.query(
      `SELECT c.project_id,p.name AS project_name,c.grower_account_id,c.capture_quota,c.id,c.status,c.notes,c.signed_at,c.closed_at,c.created_at,
      (SELECT count(*)::int FROM contracts.contract_capture allocation WHERE allocation.contract_id=c.id) AS approved_captures,
      a.name AS agreement_name,a.description,a.capture_payment,a.capture_payment_currency,a.max_captures,
      a.growing_organization_id AS organization_id,o.org_name AS organization_name,
      nullif(trim(concat_ws(' ',w.first_name,w.last_name)),'') AS worker_name
      FROM contracts.contract c JOIN contracts.agreement a ON a.id=c.agreement_id
      LEFT JOIN stakeholder.stakeholder o ON o.id=a.growing_organization_id
      LEFT JOIN treetracker.grower_account w ON w.id=c.grower_account_id
      LEFT JOIN stakeholder.project p ON p.id=c.project_id
      WHERE c.listed IS TRUE AND ($1::uuid IS NULL OR a.growing_organization_id=$1 OR a.owner_id=$1)
      AND ($2='' OR strpos(lower(concat_ws(' ',a.name,p.name,o.org_name,w.first_name,w.last_name,c.notes)),$2)>0)
      ORDER BY c.created_at DESC,c.id LIMIT $3 OFFSET $4`,
      [scope, search, size + 1, offset],
    );
    return this.page(result.rows, size);
  }
  async contractDocuments(request: KeycloakRequest, id: string) {
    const scope = await this.organization(request);
    await this.requirePermission(request, scope, 'view_contracts');
    const result = await this.pool.query(
      `SELECT d.id,d.name,d.description,d.version,d.hardcopy_url
      FROM contracts.contract c JOIN contracts.agreement a ON a.id=c.agreement_id
      JOIN contracts.contract_document cd ON cd.contract_id=c.id AND cd.listed IS TRUE
      JOIN contracts.document d ON d.id=cd.document_id AND d.listed IS TRUE
      WHERE c.id=$1 AND ($2::uuid IS NULL OR a.growing_organization_id=$2 OR a.owner_id=$2)`,
      [uuid(id), scope],
    );
    return { rows: result.rows };
  }
  async speciesChoices(request: KeycloakRequest, query: Query) {
    const organization = await this.organization(
      request,
      query.organizationId,
      true,
    );
    const projects = query.projectIds
      ? String(query.projectIds)
          .split(',')
          .map((id) => (id === 'none' ? null : uuid(id, 'Project')))
      : [null];
    if (projects.length > 100)
      throw new DomainError(400, 'Too many project scopes');
    for (const projectId of new Set(projects)) {
      if (projectId)
        await this.selectionScope(request, {
          organizationId: organization,
          projectId,
        });
    }
    const rows = await effectiveSpecies(
      this.pool,
      projects.map((project_id) => ({
        organization_id: organization!,
        project_id,
      })),
    );
    const search = (
      text(query.search, 'Search', false, 160) ?? ''
    ).toLowerCase();
    return {
      rows: rows.filter(
        (row) =>
          !search ||
          [row.herbarium_name, row.scientific_name]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(search),
      ),
    };
  }
  async species(query: Query) {
    const { size, offset } = paging(query),
      search = (text(query.search, 'Search', false, 160) ?? '').toLowerCase();
    const result = await this.pool.query(
      `SELECT s.*,s.updated_at::text AS updated_at,
      (SELECT string_agg(c.common_name,', ' ORDER BY c.common_name) FROM herbarium.common_name c
      WHERE c.species_id=s.id AND c.active IS TRUE AND NOT EXISTS(SELECT 1 FROM herbarium.organization_species os WHERE os.common_name_id=c.id)) AS common_name
      FROM herbarium.species s WHERE ($1='' OR strpos(lower(concat_ws(' ',s.herbarium_name,s.scientific_name,s.legacy_catalogue_name)),$1)>0
      OR EXISTS(SELECT 1 FROM herbarium.common_name c WHERE c.species_id=s.id AND c.active IS TRUE AND NOT EXISTS(SELECT 1 FROM herbarium.organization_species os WHERE os.common_name_id=c.id) AND strpos(lower(c.common_name),$1)>0))
      AND ($2::boolean OR NOT s.is_hidden) ORDER BY coalesce(s.herbarium_name,s.scientific_name,s.legacy_catalogue_name),s.id LIMIT $3 OFFSET $4`,
      [search, query.includeHidden === 'true', size + 1, offset],
    );
    return this.page(result.rows, size);
  }
  async saveSpecies(id: string | undefined, body: Query) {
    const names = speciesNames(body, !id);
    const values = [
      names.scientific_name,
      text(body.description, 'Description', false, 10000) ?? '',
      text(body.morphology, 'Morphology', false, 255),
      imageUrl(body.reference_url),
      body.is_hidden === true,
      body.is_default !== false,
      names.herbarium_name,
    ];
    const result = id
      ? await this.pool.query(
          `UPDATE herbarium.species SET scientific_name=$1,description=$2,morphology=$3,
        reference_url=$4,is_hidden=$5,is_default=$6,herbarium_name=CASE WHEN $8::boolean THEN $7 ELSE herbarium_name END,updated_at=clock_timestamp()
        WHERE id=$9 AND updated_at IS NOT DISTINCT FROM $10::timestamptz RETURNING *`,
          [
            ...values,
            Object.prototype.hasOwnProperty.call(body, 'herbarium_name'),
            uuid(id),
            this.version(body),
          ],
        )
      : await this.pool.query(
          `INSERT INTO herbarium.species
        (scientific_name,description,morphology,reference_url,is_hidden,is_default,herbarium_name,id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [...values, randomUUID()],
        );
    if (!result.rowCount)
      throw new DomainError(409, 'Species changed. Refresh before saving.');
    return result.rows[0];
  }
  async selectionScope(request: KeycloakRequest, query: Query) {
    const organization = await this.organization(
        request,
        query.organizationId,
        true,
      ),
      project = query.projectId ? uuid(query.projectId, 'Project') : null;
    if (project) {
      const result = await this.pool.query(
        'SELECT id FROM stakeholder.project WHERE id=$1 AND organization_id=$2',
        [project, organization],
      );
      if (!result.rowCount)
        throw new DomainError(403, 'Project is outside this organization');
    }
    return { organization, project };
  }
  async speciesSelection(request: KeycloakRequest, query: Query) {
    const { organization, project } = await this.selectionScope(request, query);
    const result = await this.pool.query(
      `SELECT ss.*,s.herbarium_name,s.scientific_name,s.is_hidden FROM herbarium.species_selection ss
      JOIN herbarium.species s ON s.id=ss.species_id WHERE ss.organization_id=$1
      AND (ss.project_id=$2 OR ss.project_id IS NULL) ORDER BY s.scientific_name`,
      [organization, project],
    );
    const scopes = await this.pool.query(
      'SELECT project_id FROM herbarium.species_selection_scope WHERE organization_id=$1 AND (project_id=$2 OR project_id IS NULL)',
      [organization, project],
    );
    const names = await this.pool.query(
      `SELECT c.species_id,c.common_name AS name FROM herbarium.common_name c JOIN herbarium.organization_species os ON os.common_name_id=c.id WHERE os.organization_id=$1 AND os.active AND c.active ORDER BY c.common_name`,
      [organization],
    );
    const projectRows = result.rows.filter(
        (r) => project && r.project_id === project,
      ),
      orgRows = result.rows.filter((r) => r.project_id === null);
    if (
      project &&
      (projectRows.length || scopes.rows.some((r) => r.project_id === project))
    )
      return {
        source: 'Project',
        rows: projectRows.filter((r) => !r.is_hidden),
        localNames: names.rows,
      };
    if (orgRows.length || scopes.rows.some((r) => r.project_id === null))
      return {
        source: 'Organization',
        rows: orgRows.filter((r) => !r.is_hidden),
        localNames: names.rows,
      };
    const defaults = await this.pool
      .query(`SELECT id AS species_id,herbarium_name,scientific_name,NULL::text AS local_name
      FROM herbarium.species WHERE is_default AND NOT is_hidden ORDER BY scientific_name`);
    return {
      source: 'Default catalog',
      rows: defaults.rows,
      localNames: names.rows,
    };
  }
  async saveSpeciesSelection(request: KeycloakRequest, body: Query) {
    const { organization, project } = await this.selectionScope(request, body);
    await this.requirePermission(request, organization, 'manage_species');
    if (!Array.isArray(body.species) || body.species.length > 1000)
      throw new DomainError(400, 'Choose at most 1000 species');
    const selections = body.species.map((entry: Record<string, unknown>) => ({
      species_id: uuid(entry.species_id, 'Species'),
      local_name: text(entry.local_name, 'Local name', false, 255),
    }));
    if (new Set(selections.map((s) => s.species_id)).size !== selections.length)
      throw new DomainError(400, 'Duplicate species');
    const extras = body.localNames ?? [];
    if (!Array.isArray(extras) || extras.length > 1000)
      throw new DomainError(400, 'Choose at most 1000 local names');
    const localNames = extras.map((entry: Record<string, unknown>) => ({
      species_id: uuid(entry.species_id, 'Species'),
      name: text(entry.name, 'Local name', true, 255),
    }));
    for (const entry of selections)
      if (entry.local_name)
        localNames.push({
          species_id: entry.species_id,
          name: entry.local_name,
        });
    // Older callers used an empty array to restore inheritance. New callers
    // explicitly distinguish an empty custom list from inheriting the parent.
    const inherit =
      body.inherit === true ||
      (body.inherit === undefined && !selections.length);
    if (inherit && selections.length)
      throw new DomainError(400, 'An inherited list cannot include selections');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [organization + ':species'],
      );
      const ids = [
        ...new Set([...selections, ...localNames].map((s) => s.species_id)),
      ];
      const valid = await client.query(
        'SELECT id FROM herbarium.species WHERE id=ANY($1::uuid[]) AND NOT is_hidden',
        [ids],
      );
      if (valid.rowCount !== ids.length)
        throw new DomainError(400, 'Selection contains unavailable species');
      await client.query(
        'DELETE FROM herbarium.species_selection WHERE organization_id=$1 AND project_id IS NOT DISTINCT FROM $2::uuid',
        [organization, project],
      );
      await client.query(
        'DELETE FROM herbarium.species_selection_scope WHERE organization_id=$1 AND project_id IS NOT DISTINCT FROM $2::uuid',
        [organization, project],
      );
      if (!inherit) {
        await client.query(
          'INSERT INTO herbarium.species_selection_scope(organization_id,project_id) VALUES($1,$2)',
          [organization, project],
        );
        await client.query(
          `INSERT INTO herbarium.species_selection(organization_id,project_id,species_id,local_name)
          SELECT $1::uuid,$2::uuid,species_id,local_name FROM jsonb_to_recordset($3::jsonb) AS x(species_id uuid,local_name text)`,
          [organization, project, JSON.stringify(selections)],
        );
      }
      // The existing NDM relation links organization-specific common names.
      // Unlinked common names remain the global name library.
      await client.query(
        `WITH incoming AS (
          SELECT DISTINCT ON (species_id,lower(name)) species_id,name FROM jsonb_to_recordset($2::jsonb) AS x(species_id uuid,name text)
        ), created AS (
          INSERT INTO herbarium.common_name(species_id,common_name)
          SELECT i.species_id,i.name FROM incoming i WHERE NOT EXISTS (
            SELECT 1 FROM herbarium.common_name c WHERE c.species_id=i.species_id AND lower(c.common_name)=lower(i.name) AND c.active
            AND (NOT EXISTS(SELECT 1 FROM herbarium.organization_species os WHERE os.common_name_id=c.id)
              OR EXISTS(SELECT 1 FROM herbarium.organization_species os WHERE os.common_name_id=c.id AND os.organization_id=$1 AND os.active)))
          RETURNING id
        ) INSERT INTO herbarium.organization_species(organization_id,common_name_id)
          SELECT $1::uuid,id FROM created`,
        [organization, JSON.stringify(localNames)],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.speciesSelection(request, body);
  }
  async dashboard(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId);
    const result = await this.pool.query(
      `SELECT
      (SELECT count(*) FROM stakeholder.project WHERE $1::uuid IS NULL OR organization_id=$1) AS projects,
      (SELECT count(*) FROM treetracker.grower_account g WHERE $1::uuid IS NULL OR g.organization_id=$1 OR EXISTS(SELECT 1 FROM treetracker.grower_account_org member WHERE member.grower_account_id=g.id AND member.organization_id=$1 AND member.status='active')) AS growers,
      (SELECT count(*) FROM treetracker.capture WHERE status='active' AND ($1::uuid IS NULL OR planting_organization_id=$1)) AS captures,
      (SELECT count(*) FROM field_data.session s JOIN stakeholder.stakeholder o ON lower(o.type)='organization'
        AND (o.id::text=s.organization_id OR o.entity_id::text=s.organization_id) WHERE $1::uuid IS NULL OR o.id=$1) AS sessions`,
      [scope],
    );
    const pending = await this.pool.query(
      `WITH review AS (
      SELECT s.id,s.start_time,s.created_at AS uploaded_at,s.project_id,o.id AS organization_id,
        o.org_name AS organization_name,s.originating_wallet_registration_id,count(r.id)::int AS pending_captures
      FROM field_data.session s
      JOIN stakeholder.stakeholder o ON lower(o.type)='organization' AND (o.id::text=s.organization_id OR o.entity_id::text=s.organization_id)
      JOIN field_data.raw_capture r ON r.session_id=s.id AND r.status='unprocessed'
      WHERE ($1::uuid IS NULL OR o.id=$1)
        AND NOT EXISTS(SELECT 1 FROM treetracker.capture c WHERE c.id=r.id)
      GROUP BY s.id,o.id,o.org_name
    ) SELECT review.*,p.name AS project_name,
      nullif(trim(concat_ws(' ',g.first_name,g.last_name)),'') AS grower_name,
      count(*) OVER()::int AS total_sessions,sum(pending_captures) OVER()::text AS total_pending_captures
      FROM review LEFT JOIN stakeholder.project p ON p.id=review.project_id AND p.organization_id=review.organization_id
      LEFT JOIN field_data.wallet_registration w ON w.id=review.originating_wallet_registration_id
      LEFT JOIN treetracker.grower_account g ON g.id=w.grower_account_id
      ORDER BY review.uploaded_at ASC,review.id LIMIT 6`,
      [scope],
    );
    return {
      ...result.rows[0],
      awaitingReview: pending.rows,
      awaitingReviewCount: pending.rows[0]?.total_sessions ?? 0,
      pendingCaptureCount: pending.rows[0]?.total_pending_captures ?? '0',
    };
  }
  async projectCoverage(request: KeycloakRequest, query: Query) {
    const scope = await this.organization(request, query.organizationId, true);
    const result = await this.pool.query(
      `SELECT p.id,p.name,p.code,p.status,
      coverage.session_count,public.ST_AsGeoJSON(public.ST_SimplifyPreserveTopology(coverage.geom,0.00001),6)::json AS geometry
      FROM stakeholder.project p
      LEFT JOIN LATERAL (
        SELECT count(DISTINCT s.id)::int AS session_count,
          public.ST_Union(public.ST_CollectionExtract(public.ST_MakeValid(seg.convex_hull),3)) AS geom
        FROM field_data.session s
        LEFT JOIN field_data.session_segment seg ON seg.session_id=s.id
        WHERE s.project_id=p.id AND (s.organization_id=p.organization_id::text OR s.organization_id=(SELECT entity_id::text FROM stakeholder.stakeholder WHERE id=p.organization_id))
      ) coverage ON true
      WHERE p.organization_id=$1 AND p.status<>'archived' ORDER BY p.name,p.id`,
      [scope],
    );
    return { rows: result.rows, source: 'recorded_session_coverage' };
  }
  version(body: Query) {
    if (!Object.prototype.hasOwnProperty.call(body, 'updated_at')) {
      throw new DomainError(400, 'The record version is required');
    }
    return text(body.updated_at, 'Version');
  }

  async permissions(request: KeycloakRequest, organizationId: string | null) {
    const all = [
      'verify_captures',
      'manage_projects',
      'manage_species',
      'view_contracts',
      'manage_members',
    ];
    if (
      request.user?.policy.policies.some((role) =>
        ['greenstand-admin', 'org-admin-saas'].includes(role.name),
      )
    ) {
      return all;
    }
    if (!organizationId) return [];
    const result = await this.pool.query(
      'SELECT permissions FROM stakeholder.organization_user WHERE organization_id=$1 AND keycloak_user_id=$2',
      [organizationId, request.user?.id],
    );
    return result.rows[0]?.permissions ?? ['verify_captures'];
  }

  async requirePermission(
    request: KeycloakRequest,
    organizationId: string | null,
    permission: string,
  ) {
    if (
      !(await this.permissions(request, organizationId)).includes(permission)
    ) {
      throw new DomainError(
        403,
        'Your organization role does not permit this operation',
      );
    }
  }

  page(rows: Record<string, unknown>[], size: number) {
    return { rows: rows.slice(0, size), hasNext: rows.length > size };
  }
}
