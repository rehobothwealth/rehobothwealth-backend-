import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Assets and portfolios (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const createdAssetIds: string[] = [];
  const password = 'correct-horse-battery-staple';
  const uniqueSuffix = Date.now().toString(36).slice(-6).toUpperCase();
  const assetSymbol = `T${uniqueSuffix}`;
  const assetIssuer = Keypair.random().publicKey();

  let userAId: string;
  let userAToken: string;
  let adminToken: string;
  let userBId: string;
  let userBToken: string;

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
    };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const emailA = `assets-portfolios-a-${Date.now()}@example.com`;
    const emailB = `assets-portfolios-b-${Date.now()}@example.com`;

    const userA = await registerAndLogin(emailA, 'User A');
    userAId = userA.userId;
    userAToken = userA.token;

    const userB = await registerAndLogin(emailB, 'User B');
    userBId = userB.userId;
    userBToken = userB.token;

    await prisma.user.update({
      where: { id: userAId },
      data: { role: 'ADMIN' },
    });

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailA, password })
      .expect(200);
    adminToken = adminLogin.body.data.accessToken;
  });

  afterAll(async () => {
    if (createdAssetIds.length > 0) {
      await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  describe('Assets', () => {
    it('rejects asset mutations from non-admin users', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/assets')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          symbol: assetSymbol,
          name: 'Non-admin asset',
          assetType: 'STELLAR_CREDIT',
          issuer: assetIssuer,
        })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/v1/assets/${randomUUID()}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Nope' })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/assets/${randomUUID()}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(403);

      await request(app.getHttpServer()).get('/api/v1/assets').expect(401);
    });

    it('validates asset creation rules', async () => {
      const missingIssuer = await request(app.getHttpServer())
        .post('/api/v1/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          symbol: assetSymbol,
          name: 'Missing issuer',
          assetType: 'STELLAR_CREDIT',
        })
        .expect(400);
      expect(missingIssuer.body.message).toBe('Stellar credit assets require an issuer');

      const nativeWithIssuer = await request(app.getHttpServer())
        .post('/api/v1/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          symbol: assetSymbol,
          name: 'Native with issuer',
          assetType: 'NATIVE',
          issuer: assetIssuer,
        })
        .expect(400);
      expect(nativeWithIssuer.body.message).toBe('Native assets must not have an issuer');

      const invalidIssuer = await request(app.getHttpServer())
        .post('/api/v1/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          symbol: assetSymbol,
          name: 'Invalid issuer',
          assetType: 'STELLAR_CREDIT',
          issuer: 'not-a-stellar-key',
        })
        .expect(400);
      expect(invalidIssuer.body.message).toBe('Asset issuer must be a valid Stellar public key');
    });

    it('supports admin create, list, get, update, duplicate detection and delete', async () => {
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          symbol: assetSymbol,
          name: 'E2E Test Asset',
          assetType: 'STELLAR_CREDIT',
          issuer: assetIssuer,
          network: 'testnet',
          decimals: 7,
        })
        .expect(201);

      expect(createResponse.body.data).toMatchObject({
        symbol: assetSymbol,
        name: 'E2E Test Asset',
        assetType: 'STELLAR_CREDIT',
        issuer: assetIssuer,
        network: 'testnet',
        decimals: 7,
        isActive: true,
      });
      const assetId = createResponse.body.data.id as string;
      createdAssetIds.push(assetId);

      const duplicate = await request(app.getHttpServer())
        .post('/api/v1/assets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          symbol: assetSymbol,
          name: 'Duplicate',
          assetType: 'STELLAR_CREDIT',
          issuer: assetIssuer,
          network: 'testnet',
        })
        .expect(409);
      expect(duplicate.body.message).toBe(
        'An asset with this symbol, issuer and network already exists',
      );

      const listResponse = await request(app.getHttpServer())
        .get('/api/v1/assets')
        .query({ symbol: assetSymbol })
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(listResponse.body.data).toEqual([
        expect.objectContaining({ id: assetId, symbol: assetSymbol }),
      ]);

      const getResponse = await request(app.getHttpServer())
        .get(`/api/v1/assets/${assetId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(getResponse.body.data.id).toBe(assetId);

      await request(app.getHttpServer())
        .get('/api/v1/assets/not-a-uuid')
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/assets/${assetId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Should fail' })
        .expect(403);

      const updateResponse = await request(app.getHttpServer())
        .patch(`/api/v1/assets/${assetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Updated E2E Test Asset', isActive: false })
        .expect(200);
      expect(updateResponse.body.data).toMatchObject({
        id: assetId,
        name: 'Updated E2E Test Asset',
        isActive: false,
      });

      const filteredResponse = await request(app.getHttpServer())
        .get('/api/v1/assets')
        .query({ symbol: assetSymbol, isActive: 'false' })
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(filteredResponse.body.data).toEqual([
        expect.objectContaining({ id: assetId, isActive: false }),
      ]);

      const deleteResponse = await request(app.getHttpServer())
        .delete(`/api/v1/assets/${assetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(deleteResponse.body.data.id).toBe(assetId);

      await request(app.getHttpServer())
        .get(`/api/v1/assets/${assetId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);
    });
  });

  describe('Portfolios', () => {
    it('validates portfolio payloads', async () => {
      const emptyName = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: '   ' })
        .expect(400);
      expect(emptyName.body.message).toBe('Portfolio name must not be empty');

      const invalidCurrency = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Invalid currency', baseCurrency: 'US' })
        .expect(400);
      expect(invalidCurrency.body.success).toBe(false);

      await request(app.getHttpServer()).get('/api/v1/portfolios').expect(401);
    });

    it('supports CRUD with strict ownership isolation', async () => {
      const createAResponse = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          name: 'E2E Growth',
          description: 'Long-term portfolio',
          baseCurrency: 'usd',
        })
        .expect(201);

      expect(createAResponse.body.data).toMatchObject({
        userId: userAId,
        name: 'E2E Growth',
        description: 'Long-term portfolio',
        baseCurrency: 'USD',
      });
      const portfolioAId = createAResponse.body.data.id as string;

      const duplicateA = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'E2E Growth' })
        .expect(409);
      expect(duplicateA.body.message).toBe('A portfolio with this name already exists');

      const createBResponse = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ name: 'E2E Growth' })
        .expect(201);
      const portfolioBId = createBResponse.body.data.id as string;
      expect(createBResponse.body.data.userId).toBe(userBId);

      const listA = await request(app.getHttpServer())
        .get('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);
      expect(listA.body.data).toEqual([
        expect.objectContaining({ id: portfolioAId, userId: userAId }),
      ]);

      const listB = await request(app.getHttpServer())
        .get('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(listB.body.data).toEqual([
        expect.objectContaining({ id: portfolioBId, userId: userBId }),
      ]);

      await request(app.getHttpServer())
        .get(`/api/v1/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/api/v1/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ name: 'Hijacked' })
        .expect(404);

      await request(app.getHttpServer())
        .delete(`/api/v1/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      const updateAResponse = await request(app.getHttpServer())
        .patch(`/api/v1/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          name: 'E2E Growth Updated',
          description: 'Updated description',
          baseCurrency: 'eur',
        })
        .expect(200);

      expect(updateAResponse.body.data).toMatchObject({
        id: portfolioAId,
        userId: userAId,
        name: 'E2E Growth Updated',
        description: 'Updated description',
        baseCurrency: 'EUR',
      });

      const secondPortfolioA = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Second Portfolio' })
        .expect(201);
      const secondPortfolioAId = secondPortfolioA.body.data.id as string;

      const renameConflict = await request(app.getHttpServer())
        .patch(`/api/v1/portfolios/${secondPortfolioAId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'E2E Growth Updated' })
        .expect(409);
      expect(renameConflict.body.message).toBe('A portfolio with this name already exists');

      await request(app.getHttpServer())
        .delete(`/api/v1/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .delete(`/api/v1/portfolios/${portfolioBId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .delete(`/api/v1/portfolios/${secondPortfolioAId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);

      const auditLog = await prisma.auditLog.findFirst({
        where: { userId: userAId, action: 'portfolio.created' },
      });
      expect(auditLog).not.toBeNull();
    });
  });
});
