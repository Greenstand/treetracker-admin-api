import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { subscriptionUsage } from './subscriptionUsage';
import { contractAccess } from './checkout';
import { subscriptionPlans } from './plans';
export async function dashboardUsage(
  s: AdminDomainService,
  req: KeycloakRequest,
  q: Record<string, unknown>,
) {
  const usage = await subscriptionUsage(s, req, q);
  let plan: string | null = null,
    billingUnavailable = false;
  try {
    const subscription = await contractAccess(s, req, q, false);
    plan = subscription.plan ?? null;
  } catch {
    billingUnavailable = true;
  }
  return {
    usage,
    plan,
    billingUnavailable,
    plans: subscriptionPlans.map(
      ({ name, projects, captures, growers, proposed }) => ({
        name,
        projects,
        captures,
        growers,
        proposed,
      }),
    ),
  };
}
export async function projectProgress(
  s: AdminDomainService,
  req: KeycloakRequest,
  q: Record<string, unknown>,
) {
  const org = await s.organization(req, q.organizationId, true);
  const rows = (
    await s.pool.query(
      `WITH sessions AS MATERIALIZED (
   SELECT se.id,se.project_id FROM field_data.session se JOIN stakeholder.stakeholder o ON o.id=$1
   WHERE se.organization_id=o.id::text OR se.organization_id=o.entity_id::text
 ), captures AS (
   SELECT r.id,se.project_id FROM sessions se JOIN field_data.raw_capture r ON r.session_id=se.id
   UNION SELECT c.id,se.project_id FROM sessions se JOIN treetracker.capture c ON c.session_id=se.id
     WHERE c.status='active' AND c.planting_organization_id=$1
 ), totals AS (SELECT project_id,count(*)::int AS managed_captures FROM captures GROUP BY project_id),
 trees AS (SELECT se.project_id,count(DISTINCT t.id)::int AS recorded_trees FROM sessions se
   JOIN treetracker.capture c ON c.session_id=se.id AND c.status='active' AND c.planting_organization_id=$1
   JOIN treetracker.tree t ON t.id=c.tree_id AND t.status='active' GROUP BY se.project_id)
 SELECT p.id,p.name,p.code,p.status,p.target_captures,p.target_trees,
   coalesce(totals.managed_captures,0) AS managed_captures,coalesce(trees.recorded_trees,0) AS recorded_trees
 FROM stakeholder.project p LEFT JOIN totals ON totals.project_id=p.id LEFT JOIN trees ON trees.project_id=p.id
 WHERE p.organization_id=$1 AND p.status<>'archived' ORDER BY p.name,p.id`,
      [org],
    )
  ).rows;
  return { rows };
}
export async function owedPayments(
  s: AdminDomainService,
  req: KeycloakRequest,
  q: Record<string, unknown>,
) {
  const org = await s.organization(req, q.organizationId, true);
  if (
    !req.user?.policy.policies.some((p) =>
      ['greenstand-admin', 'org-admin-saas'].includes(p.name),
    )
  )
    return { available: false, reason: 'administrator_required' };
  const access = await contractAccess(s, req, q);
  if (!access.allowed) return { available: false, reason: 'upgrade_required' };
  const result = await s.pool.query(
    `SELECT e.currency::text AS currency,sum(greatest(e.amount-coalesce(settled.amount,0),0))::text AS amount,
   count(*)::int AS earnings_count,count(DISTINCT e.worker_id)::int AS payees
   FROM earnings.earnings e JOIN contracts.contract c ON c.id=e.contract_id
   JOIN contracts.agreement a ON a.id=c.agreement_id
   LEFT JOIN LATERAL (SELECT sum(pa.amount) AS amount FROM earnings.payment_allocation pa
     JOIN earnings.payment payment ON payment.id=pa.payment_id
     WHERE pa.earnings_id=e.id AND payment.status='confirmed') settled ON true
   WHERE a.growing_organization_id=$1 AND e.active AND e.status='calculated'
     AND e.paid_at IS NULL AND e.payment_confirmed_at IS NULL
     AND e.amount>coalesce(settled.amount,0)
   GROUP BY e.currency ORDER BY e.currency`,
    [org],
  );
  return {
    available: true,
    rows: result.rows,
    source: 'linked_calculated_unpaid_earnings',
  };
}
