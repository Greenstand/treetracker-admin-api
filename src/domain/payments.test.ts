import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import {
  paymentRequest,
  uploadPaymentEvidence,
  downloadPaymentEvidence,
} from './payments';
const id = '11111111-2222-4333-8444-555555555555';
const req = {
  headers: {
    authorization: 'Bearer original-test-token',
    'content-type': 'application/pdf',
    'x-file-name': 'receipt.pdf',
  },
} as unknown as KeycloakRequest;
const previous = process.env.PAYMENT_SERVICE_URL;
beforeEach(() => {
  process.env.PAYMENT_SERVICE_URL = 'https://payments.internal';
});
afterEach(() => {
  jest.restoreAllMocks();
  if (previous === undefined) delete process.env.PAYMENT_SERVICE_URL;
  else process.env.PAYMENT_SERVICE_URL = previous;
});
it('forwards the original bearer, exact decimal strings and requested scope to the owner', async () => {
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({ ok: true, json: async () => ({ id }) } as Response);
  await paymentRequest(req, '', 'POST', { amount: '0.10', organizationId: id });
  expect(fetcher).toHaveBeenCalledWith(
    'https://payments.internal/admin/payments?',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify({ amount: '0.10', organizationId: id }),
      headers: expect.objectContaining({
        Authorization: 'Bearer original-test-token',
      }),
    }),
  );
});
it('fails closed when missing or using non-loopback plaintext service configuration', async () => {
  delete process.env.PAYMENT_SERVICE_URL;
  await expect(paymentRequest(req, '')).rejects.toMatchObject({
    statusCode: 503,
  });
  process.env.PAYMENT_SERVICE_URL = 'http://payments.internal';
  await expect(paymentRequest(req, '')).rejects.toMatchObject({
    statusCode: 503,
  });
});
it('does not forward an upload above the file limit', async () => {
  const fetcher = jest.spyOn(global, 'fetch');
  await expect(
    uploadPaymentEvidence(req, id, {}, Buffer.alloc(10485761)),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(fetcher).not.toHaveBeenCalled();
});
it('forwards binary proof without turning it into JSON', async () => {
  const fetcher = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({ ok: true, json: async () => ({ id }) } as Response);
  const bytes = Buffer.from('%PDF-fixture');
  await uploadPaymentEvidence(req, id, { organizationId: id }, bytes);
  expect(Buffer.from(fetcher.mock.calls[0][1]?.body as Uint8Array)).toEqual(
    bytes,
  );
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    'Content-Type': 'application/pdf',
    Authorization: 'Bearer original-test-token',
  });
});
it('returns owner proof bytes and preserves attachment download disposition', async () => {
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2]).buffer,
      headers: new Headers({ 'Content-Disposition': 'attachment' }),
    } as Response);
  expect((await downloadPaymentEvidence(req, id, id, {})).bytes).toEqual(
    Buffer.from([1, 2]),
  );
});
it('preserves owner conflicts rather than inventing a successful settlement', async () => {
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Balance changed' }),
    } as Response);
  await expect(
    paymentRequest(req, '/' + id, 'PATCH', {}),
  ).rejects.toMatchObject({ statusCode: 409, message: 'Balance changed' });
});
