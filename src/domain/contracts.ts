import { AdminDomainService } from './service';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { DomainError, uuid } from './validation';
type Query = Record<string, unknown>;
export async function contractServiceRequest(
  req: KeycloakRequest,
  path: string,
  method = 'GET',
  data?: Query,
) {
  const configured = process.env.CONTRACT_SERVICE_URL;
  if (!configured)
    throw new DomainError(503, 'The contract service is not configured');
  const root = new URL(configured);
  if (
    root.protocol === 'http:' &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname)
  )
    throw new DomainError(
      503,
      'The contract service requires HTTPS outside loopback development',
    );
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    root.username ||
    root.password ||
    root.search ||
    root.hash
  )
    throw new DomainError(503, 'The contract service URL is invalid');
  const authorization = req.headers?.authorization;
  if (!authorization?.startsWith('Bearer '))
    throw new DomainError(401, 'Sign in is required');
  const url = root.toString().replace(/\/$/, '') + '/admin' + path;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      redirect: 'error',
      headers: {
        Authorization: authorization,
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(45000),
    });
  } catch {
    throw new DomainError(503, 'The contract service is unavailable');
  }
  let result: { error?: string };
  try {
    result = (await response.json()) as { error?: string };
  } catch {
    throw new DomainError(
      503,
      'The contract service returned an invalid response',
    );
  }
  if (!response.ok)
    throw new DomainError(
      [400, 401, 403, 404, 409, 422].includes(response.status)
        ? response.status
        : 503,
      result.error || 'The contract service could not complete this operation',
    );
  return result;
}
function queryPath(path: string, q: Query) {
  const params = new URLSearchParams();
  for (const key of ['organizationId', 'search', 'page', 'size'])
    if (q[key] !== undefined) params.set(key, String(q[key]));
  return path + '?' + params;
}
export const contractOptions = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  q: Query,
) => contractServiceRequest(r, queryPath('/contract-options', q));
export const agreementOptions = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  q: Query,
) => contractServiceRequest(r, queryPath('/agreement-options', q));
export const agreements = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  q: Query,
) => contractServiceRequest(r, queryPath('/agreements', q));
export const contractHistory = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  id: string,
) => contractServiceRequest(r, '/contracts/' + uuid(id) + '/history');
export const agreementHistory = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  id: string,
) => contractServiceRequest(r, '/agreements/' + uuid(id) + '/history');
export const contractCaptures = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  id: string,
  q: Query,
) =>
  contractServiceRequest(
    r,
    queryPath('/contracts/' + uuid(id) + '/captures', q),
  );
export const saveContract = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  id: string | undefined,
  b: Query,
) =>
  contractServiceRequest(
    r,
    '/contracts' + (id ? '/' + uuid(id) : ''),
    id ? 'PATCH' : 'POST',
    b,
  );
export const saveAgreement = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  id: string | undefined,
  b: Query,
) =>
  contractServiceRequest(
    r,
    '/agreements' + (id ? '/' + uuid(id) : ''),
    id ? 'PATCH' : 'POST',
    b,
  );
export const workerVerification = (
  _s: AdminDomainService,
  r: KeycloakRequest,
  id: string,
  b?: Query,
) =>
  contractServiceRequest(
    r,
    '/growers/' + uuid(id) + '/worker-verification',
    b ? 'POST' : 'GET',
    b,
  );
