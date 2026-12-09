import { captureRows, exportCaptures } from './captures';
import { matchingRequest, matchingCapturePath } from './matching';
import {
  dashboardUsage,
  projectProgress,
  owedPayments,
} from './dashboardInsights';
import {
  agreements,
  agreementOptions,
  saveAgreement,
  agreementHistory,
  contractOptions,
  workerVerification,
  saveContract,
  contractHistory,
  contractCaptures,
} from './contracts';
import express, { Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { readFileSync } from 'fs';
import getDatasource from '../datasources/config';
import { KeycloakRequest } from '../middleware/keycloakMiddleware';
import { AdminDomainService } from './service';
import { DomainError, uuid } from './validation';
import { subscriptionPlanCatalog } from './plans';
import { members, saveMember } from './members';
import { billingStatus, openBilling, contractAccess } from './checkout';
import { verificationQueue, verifyCaptures } from './verification';
import {
  projectGrowers,
  projectGrowerHistory,
  changeProjectGrower,
} from './projectGrowers';
import { subscriptionUsage } from './subscriptionUsage';
import { captureTags } from './captureTags';
import { sessionProject, changeSessionProject } from './sessionProject';
import { allocationPreview } from './growerAllocation';
import { growerTransfers, transferGrower } from './growerTransfer';
import {
  paymentRequest,
  uploadPaymentEvidence,
  downloadPaymentEvidence,
} from './payments';

export function createDomainRouter(service: AdminDomainService) {
  const router = express.Router();
  router.use(
    (request: KeycloakRequest, _response: Response, next: NextFunction) => {
      if (!request.user)
        return next(new DomainError(401, 'Sign in is required'));
      if (
        !request.user.policy.policies.some((p) =>
          ['greenstand-admin', 'org', 'org-admin-saas'].includes(p.name),
        )
      ) {
        return next(new DomainError(403, 'Organization access is required'));
      }
      next();
    },
  );
  router.get('/captures', (req: KeycloakRequest, res, next) =>
    captureRows(service, req, req.query)
      .then((value) => res.json(value))
      .catch(next),
  );
  router.get('/captures/export', (req: KeycloakRequest, res, next) =>
    exportCaptures(service, req, req.query)
      .then((value) =>
        res
          .set({
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="captures.csv"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Export-Limited': String(value.truncated),
          })
          .send(value.csv),
      )
      .catch(next),
  );
  router.get('/matching', (req: KeycloakRequest, res, next) =>
    matchingRequest(req, '', req.query)
      .then((value) => res.json(value))
      .catch(next),
  );
  router.get('/matching/history', (req: KeycloakRequest, res, next) =>
    matchingRequest(req, '/history', req.query)
      .then((value) => res.json(value))
      .catch(next),
  );
  router.get('/matching/:id', (req: KeycloakRequest, res, next) =>
    Promise.resolve()
      .then(() =>
        matchingRequest(req, matchingCapturePath(req.params.id), req.query),
      )
      .then((value) => res.json(value))
      .catch(next),
  );
  router.get(
    '/matching/:id/trees/:treeId/history',
    (req: KeycloakRequest, res, next) =>
      Promise.resolve()
        .then(() =>
          matchingRequest(
            req,
            matchingCapturePath(req.params.id) +
              '/trees/' +
              uuid(req.params.treeId) +
              '/history',
            req.query,
          ),
        )
        .then((value) => res.json(value))
        .catch(next),
  );
  router.post('/matching/:id/decision', (req: KeycloakRequest, res, next) =>
    Promise.resolve()
      .then(() =>
        matchingRequest(
          req,
          matchingCapturePath(req.params.id) + '/decision',
          {},
          req.body,
        ),
      )
      .then((value) => res.json(value))
      .catch(next),
  );
  const platform = (
    request: KeycloakRequest,
    _response: Response,
    next: NextFunction,
  ) => {
    if (
      !request.user?.policy.policies.some((p) => p.name === 'greenstand-admin')
    )
      return next(new DomainError(403, 'Platform admin access is required'));
    next();
  };
  const route =
    (
      handler: (request: KeycloakRequest) => Promise<unknown>,
      created = false,
    ) =>
    (request: Request, response: Response, next: NextFunction) => {
      Promise.resolve()
        .then(() => handler(request))
        .then((result) => response.status(created ? 201 : 200).json(result))
        .catch(next);
    };
  router.get(
    '/contract-access',
    route((req) => contractAccess(service, req, req.query)),
  );
  router.get(
    '/payments/liabilities',
    route((req) =>
      paymentRequest(req, '/liabilities', 'GET', undefined, req.query),
    ),
  );
  router.get(
    '/payments',
    route((req) => paymentRequest(req, '', 'GET', undefined, req.query)),
  );
  router.post(
    '/payments',
    route((req) => paymentRequest(req, '', 'POST', req.body)),
  );
  router.get(
    '/payments/:id',
    route((req) =>
      paymentRequest(
        req,
        '/' + uuid(req.params.id),
        'GET',
        undefined,
        req.query,
      ),
    ),
  );
  router.patch(
    '/payments/:id',
    route((req) =>
      paymentRequest(req, '/' + uuid(req.params.id), 'PATCH', req.body),
    ),
  );
  router.post(
    '/payments/:id/evidence',
    express.raw({
      type: ['application/pdf', 'image/png', 'image/jpeg'],
      limit: '10mb',
    }),
    route((req) =>
      uploadPaymentEvidence(req, req.params.id, req.query, req.body),
    ),
  );
  router.get(
    '/payments/:id/evidence/:evidenceId',
    (req: KeycloakRequest, res, next) => {
      downloadPaymentEvidence(
        req,
        req.params.id,
        req.params.evidenceId,
        req.query,
      )
        .then((file) =>
          res
            .set({
              'Content-Type': 'application/octet-stream',
              'Content-Disposition': file.disposition,
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            })
            .send(file.bytes),
        )
        .catch(next);
    },
  );
  router.use((req: KeycloakRequest, _res: Response, next: NextFunction) => {
    if (
      !(
        ['GET', 'HEAD'].includes(req.method) &&
        (req.path === '/contracts' ||
          /^\/contracts\/[^/]+\/documents$/.test(req.path))
      )
    )
      return next();
    contractAccess(service, req, {
      organizationId: req.body?.organizationId || req.query.organizationId,
    })
      .then((access) =>
        access.allowed
          ? next()
          : next(
              new DomainError(
                403,
                'Contracts and agreements require a Base or Crown subscription',
              ),
            ),
      )
      .catch(next);
  });
  router.get(
    '/context',
    route(async (req) => {
      const organizationId = await service.organization(req);
      return {
        organizationId,
        permissions: await service.permissions(req, organizationId),
      };
    }),
  );
  router.get(
    '/dashboard/usage',
    route((req) => dashboardUsage(service, req, req.query)),
  );
  router.get(
    '/dashboard/project-progress',
    route((req) => projectProgress(service, req, req.query)),
  );
  router.get(
    '/dashboard/owed-payments',
    route((req) => owedPayments(service, req, req.query)),
  );
  router.get(
    '/dashboard/project-coverage',
    route((req) => service.projectCoverage(req, req.query)),
  );
  router.get(
    '/dashboard',
    route((req) => service.dashboard(req, req.query)),
  );
  router.get(
    '/organizations',
    route((req) => service.organizations(req, req.query)),
  );
  router.post(
    '/organizations',
    platform,
    route((req) => service.saveOrganization(undefined, req.body), true),
  );
  router.patch(
    '/organizations/:id',
    platform,
    route((req) => service.saveOrganization(req.params.id, req.body)),
  );
  router.get(
    '/projects',
    route((req) => service.projects(req, req.query)),
  );
  router.post(
    '/projects',
    route((req) => service.saveProject(req, undefined, req.body), true),
  );
  router.patch(
    '/projects/:id',
    route((req) => service.saveProject(req, req.params.id, req.body)),
  );
  router.get(
    '/projects/:id/growers',
    route((req) => projectGrowers(service, req, req.params.id, req.query)),
  );
  router.get(
    '/projects/:id/grower-history',
    route((req) =>
      projectGrowerHistory(service, req, req.params.id, req.query),
    ),
  );
  router.post(
    '/projects/:id/growers/:growerId',
    route((req) =>
      changeProjectGrower(
        service,
        req,
        req.params.id,
        req.params.growerId,
        req.body,
      ),
    ),
  );
  router.get(
    '/capture-tags',
    route((req) => captureTags(service, req, req.query)),
  );
  router.get(
    '/verification',
    route((req) => verificationQueue(service, req, req.query)),
  );
  router.post(
    '/verification',
    route((req) => verifyCaptures(service, req, req.body)),
  );
  router.get(
    '/growers/:id/allocation-preview',
    platform,
    route((req) => allocationPreview(service, req, req.params.id, req.query)),
  );
  router.get(
    '/growers/:id/organization-history',
    platform,
    route((req) => growerTransfers(service, req, req.params.id)),
  );
  router.post(
    '/growers/:id/organization',
    platform,
    route((req) => transferGrower(service, req, req.params.id, req.body)),
  );
  router.get(
    '/growers',
    route((req) => service.growers(req, req.query)),
  );
  router.get(
    '/growers/:id',
    route((req) => service.growerAccount(req, req.params.id, req.query)),
  );
  router.get(
    '/sessions',
    route((req) => service.sessions(req, req.query)),
  );
  router.get(
    '/sessions/:id/project',
    route((req) => sessionProject(service, req, req.params.id, req.query)),
  );
  router.post(
    '/sessions/:id/project',
    route((req) => changeSessionProject(service, req, req.params.id, req.body)),
  );
  router.get(
    '/sessions/:id/map',
    route((req) => service.sessionMap(req, req.params.id)),
  );
  router.get(
    '/sessions/:id/captures',
    route((req) => service.sessionDetail(req, req.params.id)),
  );
  router.get(
    '/agreement-options',
    route((req) => agreementOptions(service, req, req.query)),
  );
  router.post(
    '/agreements',
    route((req) => saveAgreement(service, req, undefined, req.body), true),
  );
  router.patch(
    '/agreements/:id',
    route((req) => saveAgreement(service, req, req.params.id, req.body)),
  );
  router.get(
    '/agreements/:id/history',
    route((req) => agreementHistory(service, req, req.params.id)),
  );
  router.get(
    '/agreements',
    route((req) => agreements(service, req, req.query)),
  );
  router.get(
    '/contract-options',
    route((req) => contractOptions(service, req, req.query)),
  );
  router.post(
    '/contracts',
    route((req) => saveContract(service, req, undefined, req.body), true),
  );
  router.patch(
    '/contracts/:id',
    route((req) => saveContract(service, req, req.params.id, req.body)),
  );
  router.get(
    '/contracts/:id/history',
    route((req) => contractHistory(service, req, req.params.id)),
  );
  router.get(
    '/contracts/:id/captures',
    route((req) => contractCaptures(service, req, req.params.id, req.query)),
  );
  router.get(
    '/growers/:id/worker-verification',
    platform,
    route((req) => workerVerification(service, req, req.params.id)),
  );
  router.post(
    '/growers/:id/worker-verification',
    platform,
    route(
      (req) => workerVerification(service, req, req.params.id, req.body),
      true,
    ),
  );
  router.get(
    '/contracts',
    route((req) => service.contracts(req, req.query)),
  );
  router.get(
    '/contracts/:id/documents',
    route((req) => service.contractDocuments(req, req.params.id)),
  );
  router.get(
    '/species-choices',
    route((req) => service.speciesChoices(req, req.query)),
  );
  router.get(
    '/species',
    route((req) =>
      service.species({
        ...req.query,
        includeHidden: req.user?.policy.policies.some(
          (p) => p.name === 'greenstand-admin',
        )
          ? req.query.includeHidden
          : 'false',
      }),
    ),
  );
  router.post(
    '/species',
    platform,
    route((req) => service.saveSpecies(undefined, req.body), true),
  );
  router.patch(
    '/species/:id',
    platform,
    route((req) => service.saveSpecies(req.params.id, req.body)),
  );
  router.get(
    '/species-selection',
    route((req) => service.speciesSelection(req, req.query)),
  );
  router.put(
    '/species-selection',
    route((req) => service.saveSpeciesSelection(req, req.body)),
  );
  router.get(
    '/saas/users',
    platform,
    route(async (req) =>
      (await import('./billing')).saasUsers(service.pool, req.query),
    ),
  );
  router.get(
    '/billing',
    route((req) => billingStatus(service, req, req.query)),
  );
  router.post(
    '/billing/session',
    route((req) => openBilling(service, req, req.body)),
  );
  router.get(
    '/organization-users',
    route((req) => members(service, req, req.query)),
  );
  router.put(
    '/organization-users/:id',
    route((req) => saveMember(service, req, req.params.id, req.body)),
  );
  router.get(
    '/subscription-usage',
    route((req) => subscriptionUsage(service, req, req.query)),
  );
  router.get(
    '/subscription-plans',
    route(async () => ({
      captureAllowanceBasis: 'total-managed',
      plans: await subscriptionPlanCatalog(),
    })),
  );
  router.use(
    (
      error: Error & { code?: string; statusCode?: number },
      _req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      if (res.headersSent) return next(error);
      if (error instanceof DomainError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      if (error.code === '23505') {
        res
          .status(409)
          .json({ error: 'This code or selection already exists' });
        return;
      }
      console.error('Admin domain operation failed', error.code ?? error.name);
      res.status(503).json({
        error:
          'The domain service could not complete this operation. Try again or contact an administrator.',
      });
    },
  );
  return router;
}
export function createDomainPool() {
  const config = getDatasource();
  const pool = new Pool({
    connectionString: config.url,
    max: 5,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    connectionTimeoutMillis: 7000,
    statement_timeout: 15000,
    ssl: process.env.PGSSLROOTCERT
      ? {
          ca: readFileSync(process.env.PGSSLROOTCERT, 'utf8'),
          rejectUnauthorized: true,
        }
      : config.ssl,
  });
  pool.on('error', () => {
    // Do not log pg error/client objects; they may contain credentials.
    console.error(
      'Admin API: idle database connection lost; reconnecting on demand',
    );
  });
  return pool;
}
