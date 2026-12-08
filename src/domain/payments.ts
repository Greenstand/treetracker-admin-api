import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { DomainError, uuid } from './validation';
type Input = Record<string, unknown>;
async function owner(
  request: KeycloakRequest,
  path: string,
  method = 'GET',
  data?: Input | Buffer,
  headers: Record<string, string> = {},
) {
  if (!process.env.PAYMENT_SERVICE_URL)
    throw new DomainError(503, 'The payment service is not configured');
  const root = new URL(process.env.PAYMENT_SERVICE_URL);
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
      'Payment service requires HTTPS outside loopback',
    );
  const auth = request.headers?.authorization;
  if (!auth?.startsWith('Bearer '))
    throw new DomainError(401, 'Sign in is required');
  let response: Response;
  try {
    response = await fetch(
      root.toString().replace(/\/$/, '') + '/admin/payments' + path,
      {
        method,
        redirect: 'error',
        headers: {
          Authorization: auth,
          ...(data && !Buffer.isBuffer(data)
            ? { 'Content-Type': 'application/json' }
            : {}),
          ...headers,
        },
        body: data
          ? Buffer.isBuffer(data)
            ? new Uint8Array(data)
            : JSON.stringify(data)
          : undefined,
        signal: AbortSignal.timeout(45000),
      },
    );
  } catch {
    throw new DomainError(503, 'The payment service is unavailable');
  }
  if (!response.ok) {
    let message = 'Payment operation failed';
    try {
      const error = (await response.json()) as { error?: string };
      if (error.error) message = error.error;
    } catch {
      /* Keep safe fallback. */
    }
    throw new DomainError(
      [400, 401, 403, 404, 409, 413, 415, 422].includes(response.status)
        ? response.status
        : 503,
      message,
    );
  }
  return response;
}
function query(q: Input) {
  const params = new URLSearchParams();
  for (const name of ['organizationId', 'contractId', 'page', 'size'])
    if (q[name] !== undefined) params.set(name, String(q[name]));
  return '?' + params;
}
export async function paymentRequest(
  r: KeycloakRequest,
  path: string,
  method = 'GET',
  body?: Input,
  q: Input = {},
) {
  return (await owner(r, path + query(q), method, body)).json();
}
export async function uploadPaymentEvidence(
  r: KeycloakRequest,
  id: string,
  q: Input,
  bytes: Buffer,
) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 10485760)
    throw new DomainError(400, 'Choose a PDF, PNG or JPEG up to 10 MB');
  const mime = String(r.headers['content-type'] || '');
  if (!['application/pdf', 'image/png', 'image/jpeg'].includes(mime))
    throw new DomainError(415, 'Unsupported evidence type');
  return (
    await owner(r, '/' + uuid(id) + '/evidence' + query(q), 'POST', bytes, {
      'Content-Type': mime,
      'X-File-Name': String(r.headers['x-file-name'] || 'proof'),
    })
  ).json();
}
export async function downloadPaymentEvidence(
  r: KeycloakRequest,
  id: string,
  evidence: string,
  q: Input,
) {
  const response = await owner(
    r,
    '/' + uuid(id) + '/evidence/' + uuid(evidence) + query(q),
  );
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    disposition: response.headers.get('content-disposition') || 'attachment',
  };
}
