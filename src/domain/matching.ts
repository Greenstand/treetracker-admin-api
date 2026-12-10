import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { DomainError, uuid } from './validation';
export async function matchingRequest(
  req: KeycloakRequest,
  path: string,
  q: Record<string, unknown> = {},
  body?: Record<string, unknown>,
) {
  if (!process.env.MATCHING_SERVICE_URL)
    throw new DomainError(503, 'The matching service is not configured');
  const root = new URL(process.env.MATCHING_SERVICE_URL);
  if (
    !['http:', 'https:'].includes(root.protocol) ||
    root.username ||
    root.password ||
    root.search ||
    root.hash ||
    (root.protocol === 'http:' &&
      !['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname))
  )
    throw new DomainError(
      503,
      'Matching service requires HTTPS outside loopback',
    );
  if (!req.headers.authorization?.startsWith('Bearer '))
    throw new DomainError(401, 'Sign in is required');
  const params = new URLSearchParams();
  for (const key of [
    'organizationId',
    'sessionId',
    'projectId',
    'page',
    'size',
    'startDate',
    'endDate',
    'captureId',
  ])
    if (q[key] !== undefined) params.set(key, String(q[key]));
  let response: Response;
  try {
    response = await fetch(
      root.toString().replace(/\/$/, '') +
        '/admin/matching' +
        path +
        '?' +
        params,
      {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          Authorization: req.headers.authorization,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000),
      },
    );
  } catch {
    throw new DomainError(503, 'Matching service unavailable');
  }
  if (!response.ok) {
    let message = 'Matching operation failed';
    try {
      message =
        ((await response.json()) as { error?: string }).error || message;
    } catch {
      /* safe fallback */
    }
    throw new DomainError(
      [400, 401, 403, 404, 409].includes(response.status)
        ? response.status
        : 503,
      message,
    );
  }
  return response.json();
}
export const matchingCapturePath = (id: unknown) => '/' + uuid(id);
