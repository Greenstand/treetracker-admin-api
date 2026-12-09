import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { date, DomainError, paging, text, uuid } from './validation';
type Query = Record<string, unknown>;
export const captureColumns = {
  id: 'Capture UUID',
  reference_id: 'Reference ID',
  grower_name: 'Grower',
  grower_account_id: 'Grower UUID',
  grower_identifier: 'Grower identifier',
  device_identifier: 'Device identifier',
  organization_name: 'Organization',
  project_name: 'Project',
  session_id: 'Session UUID',
  review_status: 'Verification status',
  species_name: 'Species',
  tree_id: 'Tree UUID',
  token_id: 'Token UUID',
  tags: 'Tags',
  note: 'Notes',
  captured_at: 'Captured (UTC)',
  uploaded_at: 'Uploaded (UTC)',
  lon: 'Longitude',
  lat: 'Latitude',
  image_url: 'Image URL',
};
const observations = `WITH observations AS (
 SELECT r.id,r.reference_id,r.image_url,r.lat,r.lon,r.note,r.captured_at,r.created_at uploaded_at,r.status review_status,
 s.id session_id,s.project_id,w.grower_account_id,s.device_configuration_id,o.id organization_id,c.id processed_id,c.tree_id,c.token_id,coalesce(c.token_issued,false) token_issued,c.species_id
 FROM field_data.raw_capture r LEFT JOIN field_data.session s ON s.id=r.session_id
 LEFT JOIN field_data.wallet_registration w ON w.id=s.originating_wallet_registration_id
 LEFT JOIN stakeholder.stakeholder o ON lower(o.type)='organization' AND (o.id::text=s.organization_id OR o.entity_id::text=s.organization_id)
 LEFT JOIN treetracker.capture c ON c.id=r.id AND c.status='active' AND c.planting_organization_id=o.id
 WHERE ($1::uuid IS NULL OR o.id=$1)
 UNION ALL
 SELECT c.id,c.reference_id,c.image_url,c.lat,c.lon,c.note,c.captured_at,c.created_at,'unknown',c.session_id,s.project_id,c.grower_account_id,c.device_configuration_id,c.planting_organization_id,c.id,c.tree_id,c.token_id,coalesce(c.token_issued,false),c.species_id
 FROM treetracker.capture c LEFT JOIN field_data.session s ON s.id=c.session_id
 WHERE c.status='active' AND ($1::uuid IS NULL OR c.planting_organization_id=$1)
 AND NOT EXISTS(SELECT 1 FROM field_data.raw_capture r WHERE r.id=c.id)
), enriched AS (
 SELECT x.*,nullif(trim(concat_ws(' ',g.first_name,g.last_name)),'') grower_name,g.wallet grower_identifier,d.device_identifier,
 o.org_name organization_name,p.name project_name,nullif(concat_ws(' · ',sp.herbarium_name,sp.scientific_name),'') species_name,
 (x.review_status='approved' AND x.processed_id IS NOT NULL AND x.tree_id IS NULL AND x.token_id IS NULL AND NOT x.token_issued AND x.organization_id IS NOT NULL AND (x.project_id IS NULL OR p.id IS NOT NULL)) can_match
 FROM observations x LEFT JOIN treetracker.grower_account g ON g.id=x.grower_account_id
 LEFT JOIN field_data.device_configuration d ON d.id=x.device_configuration_id
 LEFT JOIN stakeholder.stakeholder o ON o.id=x.organization_id
 LEFT JOIN stakeholder.project p ON p.id=x.project_id AND p.organization_id=x.organization_id
 LEFT JOIN herbarium.species sp ON sp.id=x.species_id
), chosen AS (
 SELECT * FROM enriched x WHERE ($2::text[] IS NULL OR x.review_status=ANY($2))
 AND ($3::uuid IS NULL OR x.project_id=$3) AND ($4::uuid IS NULL OR x.session_id=$4)
 AND ($5::date IS NULL OR x.captured_at>=($5::date::timestamp AT TIME ZONE 'UTC'))
 AND ($6::date IS NULL OR x.captured_at<(($6::date+1)::timestamp AT TIME ZONE 'UTC'))
 AND ($7::uuid IS NULL OR x.grower_account_id=$7) AND ($8::uuid IS NULL OR x.id=$8)
 AND ($9='' OR strpos(lower(coalesce(x.device_identifier,'')),$9)>0)
 AND ($10='' OR strpos(lower(coalesce(x.grower_identifier,'')),$10)>0)
 AND ($11::uuid IS NULL OR x.species_id=$11)
 AND ($12='' OR EXISTS(SELECT 1 FROM treetracker.capture_tag ct JOIN treetracker.tag t ON t.id=ct.tag_id WHERE ct.capture_id=x.id AND ct.status='active' AND t.status='active' AND (t.owner_id=x.organization_id::text OR (t.owner_id IS NULL AND t."isPublic")) AND lower(t.name)=$12))
 AND ($13='all' OR ($13='unmatched' AND x.review_status='approved' AND x.processed_id IS NOT NULL AND x.tree_id IS NULL) OR ($13='matched' AND x.tree_id IS NOT NULL))
 AND ($14='all' OR ($14='issued' AND (x.token_id IS NOT NULL OR x.token_issued)) OR ($14='unissued' AND x.token_id IS NULL AND NOT x.token_issued))
 AND ($15='' OR strpos(lower(concat_ws(' ',x.id::text,x.reference_id::text,x.grower_name,x.grower_identifier,x.organization_name,x.project_name,x.species_name,x.note,x.device_identifier)),$15)>0)
 ORDER BY SORT DIRECTION NULLS LAST,x.id LIMIT $16 OFFSET $17
) SELECT chosen.*,(SELECT string_agg(DISTINCT t.name,', ' ORDER BY t.name) FROM treetracker.capture_tag ct JOIN treetracker.tag t ON t.id=ct.tag_id WHERE ct.capture_id=chosen.id AND ct.status='active' AND t.status='active' AND (t.owner_id=chosen.organization_id::text OR (t.owner_id IS NULL AND t."isPublic"))) tags FROM chosen ORDER BY SORT DIRECTION NULLS LAST,id`;
export async function captureRows(
  s: AdminDomainService,
  req: KeycloakRequest,
  q: Query,
  exporting = false,
) {
  const org = await s.organization(req, q.organizationId, true),
    { size, offset } = exporting ? { size: 20000, offset: 0 } : paging(q);
  const statuses =
    q.status && q.status !== 'all' ? String(q.status).split(',') : null;
  if (
    statuses?.some(
      (v) => !['approved', 'unprocessed', 'rejected', 'unknown'].includes(v),
    )
  )
    throw new DomainError(400, 'Invalid capture status');
  const start = date(q.startDate),
    end = date(q.endDate);
  if (start && end && start > end)
    throw new DomainError(400, 'Start date must not follow end date');
  const match = String(q.matchingState || 'all'),
    token = String(q.tokenStatus || 'all');
  if (
    !['all', 'matched', 'unmatched'].includes(match) ||
    !['all', 'issued', 'unissued'].includes(token)
  )
    throw new DomainError(400, 'Invalid matching/token filter');
  const sort =
      {
        captured_at: 'captured_at',
        uploaded_at: 'uploaded_at',
        grower_name: 'grower_name',
        project_name: 'project_name',
        review_status: 'review_status',
        lat: 'lat',
        lon: 'lon',
      }[String(q.sort)] || 'captured_at',
    direction = q.direction === 'asc' ? 'ASC' : 'DESC';
  const values = [
    org,
    statuses,
    q.projectId ? uuid(q.projectId) : null,
    q.sessionId ? uuid(q.sessionId) : null,
    start,
    end,
    q.growerId ? uuid(q.growerId) : null,
    q.captureId ? uuid(q.captureId) : null,
    (
      text(q.deviceIdentifier, 'Device identifier', false, 160) || ''
    ).toLowerCase(),
    (
      text(q.growerIdentifier, 'Grower identifier', false, 160) || ''
    ).toLowerCase(),
    q.speciesId ? uuid(q.speciesId) : null,
    (text(q.tag, 'Tag', false, 100) || '').toLowerCase(),
    match,
    token,
    (text(q.search, 'Search', false, 160) || '').toLowerCase(),
    size + 1,
    offset,
  ];
  const rows = (
    await s.pool.query(
      observations.replace(/SORT/g, sort).replace(/DIRECTION/g, direction),
      values,
    )
  ).rows;
  return {
    rows: rows.slice(0, size),
    hasNext: rows.length > size,
    limit: size,
  };
}
export function csvCell(value: unknown, numeric = false) {
  let v =
    value == null
      ? ''
      : value instanceof Date
      ? value.toISOString()
      : String(value);
  if (
    (/^[\s]*[=+\-@]/.test(v) || /^[\t\r\n]/.test(v)) &&
    !(numeric && /^-?\d+(?:\.\d+)?$/.test(v))
  )
    v = "'" + v;
  return '"' + v.replace(/"/g, '""') + '"';
}
export async function exportCaptures(
  s: AdminDomainService,
  req: KeycloakRequest,
  q: Query,
) {
  const columns = String(
    q.columns || 'id,grower_name,review_status,captured_at,lat,lon,image_url',
  ).split(',');
  if (
    !columns.length ||
    new Set(columns).size !== columns.length ||
    columns.some(
      (c) => !Object.prototype.hasOwnProperty.call(captureColumns, c),
    )
  )
    throw new DomainError(400, 'Choose valid unique export columns');
  const result = await captureRows(s, req, q, true);
  return {
    csv:
      '\ufeff' +
      [
        columns
          .map((c) => csvCell(captureColumns[c as keyof typeof captureColumns]))
          .join(','),
        ...result.rows.map((row) =>
          columns
            .map((c) =>
              csvCell(row[c], ['lat', 'lon', 'reference_id'].includes(c)),
            )
            .join(','),
        ),
      ].join('\r\n') +
      '\r\n',
    truncated: result.hasNext,
  };
}
