import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ComplianceCheckStatus, UserRole } from '@prisma/client';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Compliance case workflow and audit log APIs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const password = 'correct-horse-battery-staple';
  const suffix = Date.now().toString(36).slice(-6);

  let adminToken: string;
  let advisorToken: string;
  let userAId: string;
  let userAToken: string;
  let userBToken: string;
  let walletAId: string;
  let primaryCaseId: string;
  let secondaryCaseId: string;
  const createRequestId = `compliance-create-${suffix}`;

  const registerAndLogin = async (email: string, displayName: string) => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, displayName })
      .expect(201);
    createdUserIds.push(registerResponse.body.data.id);

    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    return {
      userId: registerResponse.body.data.id as string,
      token: loginResponse.body.data.accessToken as string,
      email,
    };
  };

  const login = async (email: string) => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return response.body.data.accessToken as string;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const admin = await registerAndLogin(
      `compliance-admin-${suffix}@example.com`,
      'Compliance Admin',
    );
    const advisor = await registerAndLogin(
      `compliance-advisor-${suffix}@example.com`,
      'Compliance Advisor',
    );
    const userA = await registerAndLogin(
      `compliance-user-a-${suffix}@example.com`,
      'Compliance User A',
    );
    const userB = await registerAndLogin(
      `compliance-user-b-${suffix}@example.com`,
      'Compliance User B',
    );

    userAId = userA.userId;
    userAToken = userA.token;
    userBToken = userB.token;

    await prisma.user.update({
      where: { id: admin.userId },
      data: { role: UserRole.ADMIN },
    });
    await prisma.user.update({
      where: { id: advisor.userId },
      data: { role: UserRole.ADVISOR },
    });

    adminToken = await login(admin.email);
    advisorToken = await login(advisor.email);

    const walletResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ address: Keypair.random().publicKey(), label: 'Compliance wallet A' })
      .expect(201);
    walletAId = walletResponse.body.data.id as string;
  });

  afterAll(async () => {
    try {
      if (createdUserIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.complianceCheck.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await prisma.wallet.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      await app.close();
    }
  });

  it('enforces ownership, details safety, and reviewer roles across the case workflow', async () => {
    const createResponse = await request(app.getHttpServer())
      .post('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${userAToken}`)
      .set('x-request-id', createRequestId)
      .send({
        checkType: 'KYC',
        details: { jurisdiction: 'US', source: 'self_service' },
      })
      .expect(201);
    primaryCaseId = createResponse.body.data.id as string;
    expect(createResponse.body.data).toMatchObject({
      userId: userAId,
      entityType: 'USER',
      entityId: userAId,
      checkType: 'KYC',
      status: ComplianceCheckStatus.PENDING,
      completedAt: null,
      details: { jurisdiction: 'US', source: 'self_service' },
    });

    await request(app.getHttpServer())
      .post('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        checkType: 'KYC',
        details: { wallet: { seedPhrase: 'must-not-be-stored' } },
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ checkType: 'KYC', entityType: 'WALLET', entityId: walletAId })
      .expect(404);

    const ownList = await request(app.getHttpServer())
      .get('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(ownList.body.data.map((item: { id: string }) => item.id)).toContain(primaryCaseId);

    const userBList = await request(app.getHttpServer())
      .get('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(200);
    expect(userBList.body.data).toHaveLength(0);

    await request(app.getHttpServer())
      .get(`/api/v1/compliance/cases/${primaryCaseId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/compliance/cases/${primaryCaseId}/review`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ status: 'PASSED' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/compliance/cases/${primaryCaseId}/review`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ status: 'PASSED' })
      .expect(403);

    const advisorList = await request(app.getHttpServer())
      .get('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${advisorToken}`)
      .expect(200);
    expect(advisorList.body.data.map((item: { id: string }) => item.id)).toContain(primaryCaseId);

    await request(app.getHttpServer())
      .get(`/api/v1/compliance/cases/${primaryCaseId}`)
      .set('Authorization', `Bearer ${advisorToken}`)
      .expect(200);

    const manualReview = await request(app.getHttpServer())
      .post(`/api/v1/compliance/cases/${primaryCaseId}/review`)
      .set('Authorization', `Bearer ${advisorToken}`)
      .send({
        status: 'MANUAL_REVIEW',
        details: { reviewStage: 'manual_sanctions_review' },
      })
      .expect(200);
    expect(manualReview.body.data).toMatchObject({
      status: ComplianceCheckStatus.MANUAL_REVIEW,
      completedAt: null,
      details: {
        jurisdiction: 'US',
        source: 'self_service',
        reviewStage: 'manual_sanctions_review',
      },
    });

    const passed = await request(app.getHttpServer())
      .post(`/api/v1/compliance/cases/${primaryCaseId}/review`)
      .set('Authorization', `Bearer ${advisorToken}`)
      .send({ status: 'PASSED' })
      .expect(200);
    expect(passed.body.data.status).toBe(ComplianceCheckStatus.PASSED);
    expect(passed.body.data.completedAt).not.toBeNull();

    await request(app.getHttpServer())
      .post(`/api/v1/compliance/cases/${primaryCaseId}/review`)
      .set('Authorization', `Bearer ${advisorToken}`)
      .send({ status: 'FAILED' })
      .expect(409);

    const filteredList = await request(app.getHttpServer())
      .get('/api/v1/compliance/cases?status=PASSED&checkType=KYC')
      .set('Authorization', `Bearer ${advisorToken}`)
      .expect(200);
    expect(filteredList.body.data.map((item: { id: string }) => item.id)).toContain(primaryCaseId);

    const secondCase = await request(app.getHttpServer())
      .post('/api/v1/compliance/cases')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ checkType: 'TRANSACTION_REVIEW', details: { note: 'Review requested' } })
      .expect(201);
    secondaryCaseId = secondCase.body.data.id as string;

    const failed = await request(app.getHttpServer())
      .post(`/api/v1/compliance/cases/${secondaryCaseId}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'FAILED' })
      .expect(200);
    expect(failed.body.data.status).toBe(ComplianceCheckStatus.FAILED);
    expect(failed.body.data.completedAt).not.toBeNull();

    const reviewAudits = await prisma.auditLog.findMany({
      where: {
        action: 'compliance_case.reviewed',
        entityId: primaryCaseId,
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(reviewAudits).toHaveLength(2);
    expect(
      reviewAudits.map((entry) => (entry.metadata as { toStatus?: string })?.toStatus),
    ).toEqual([ComplianceCheckStatus.MANUAL_REVIEW, ComplianceCheckStatus.PASSED]);
  });

  it('restricts audit log querying to admins and supports filtering, pagination, and single reads', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${advisorToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export')
      .set('Authorization', `Bearer ${advisorToken}`)
      .expect(403);

    const firstPage = await request(app.getHttpServer())
      .get(
        `/api/v1/audit-logs?action=compliance_case.created&userId=${userAId}&entityType=compliance_case&page=1&pageSize=1`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(firstPage.body.data.items).toHaveLength(1);
    expect(firstPage.body.data.items[0]).toMatchObject({
      action: 'compliance_case.created',
      userId: userAId,
      entityType: 'compliance_case',
    });
    expect(firstPage.body.data.pagination).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });

    const secondPage = await request(app.getHttpServer())
      .get(
        `/api/v1/audit-logs?action=compliance_case.created&userId=${userAId}&entityType=compliance_case&page=2&pageSize=1`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(secondPage.body.data.items).toHaveLength(1);
    expect(secondPage.body.data.items[0].id).not.toBe(firstPage.body.data.items[0].id);

    const requestFiltered = await request(app.getHttpServer())
      .get(`/api/v1/audit-logs?action=compliance_case.created&requestId=${createRequestId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(requestFiltered.body.data.items).toHaveLength(1);
    expect(requestFiltered.body.data.items[0].entityId).toBe(primaryCaseId);

    const entryId = firstPage.body.data.items[0].id as string;
    const single = await request(app.getHttpServer())
      .get(`/api/v1/audit-logs/${entryId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(single.body.data.id).toBe(entryId);

    await request(app.getHttpServer())
      .get('/api/v1/audit-logs/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get('/api/v1/audit-logs?from=2026-02-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/audit-logs?pageSize=201')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('exports filtered audit logs as CSV and records the export event', async () => {
    const exportResponse = await request(app.getHttpServer())
      .get(`/api/v1/audit-logs/export?action=compliance_case.created&userId=${userAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(exportResponse.headers['content-type']).toContain('text/csv');
    expect(exportResponse.headers['content-disposition']).toMatch(
      /^attachment; filename="audit-logs-\d{8}T\d{6}Z\.csv"$/,
    );

    const csv = exportResponse.text ?? (exportResponse.body as Buffer).toString('utf8');
    const lines = csv.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'id,createdAt,userId,action,entityType,entityId,requestId,ipAddress,userAgent,metadata',
    );
    expect(lines.slice(1).every((line) => line.includes('compliance_case.created'))).toBe(true);
    expect(csv).toContain(primaryCaseId);
    expect(csv).toContain(secondaryCaseId);
    expect(csv).not.toContain('"success":true');

    await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export?from=2026-02-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    const exportAudit = await prisma.auditLog.findFirst({
      where: { action: 'audit_log.exported', entityType: 'audit_log' },
      orderBy: { createdAt: 'desc' },
    });
    expect(exportAudit).not.toBeNull();
    expect(exportAudit?.metadata).toEqual(
      expect.objectContaining({
        rowCount: 2,
        filters: expect.objectContaining({
          action: 'compliance_case.created',
          userId: userAId,
        }),
      }),
    );

    const queryExportEvents = await request(app.getHttpServer())
      .get('/api/v1/audit-logs?action=audit_log.exported')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(queryExportEvents.body.data.items.length).toBeGreaterThanOrEqual(1);
  });
});
