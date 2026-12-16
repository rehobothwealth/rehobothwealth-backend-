import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  AssetType,
  StrategyStatus,
  TransactionStatus,
  TransactionType,
  TransferStatus,
  UserRole,
} from '@prisma/client';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Strategies and portfolio analytics (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const createdAssetIds: string[] = [];
  const createdStrategyIds: string[] = [];
  const password = 'correct-horse-battery-staple';
  const suffix = Date.now().toString(36).slice(-6);
  const assetSymbolA = `AA${suffix.toUpperCase()}`;
  const assetSymbolB = `BB${suffix.toUpperCase()}`;

  let adminToken: string;
  let userBId: string;
  let userBToken: string;
  let portfolioAId: string;
  let portfolioBId: string;
  let vaultA1Id: string;
  let vaultA2Id: string;
  let vaultB1Id: string;
  let linkedStrategyId: string;
  let assetAId: string;
  let assetBId: string;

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

  const registerAndVerifyWallet = async (token: string, keypair: Keypair) => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: keypair.publicKey(), label: 'Analytics wallet' })
      .expect(201);
    const walletId = registerResponse.body.data.id as string;

    const challengeResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/challenge`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const message = challengeResponse.body.data.message as string;
    const signature = Buffer.from(keypair.signMessage(message)).toString('base64');

    await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${token}`)
      .send({ challengeId: challengeResponse.body.data.challengeId, signature })
      .expect(200);

    return walletId;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const emailA = `analytics-a-${Date.now()}@example.com`;
    const emailB = `analytics-b-${Date.now()}@example.com`;

    const userA = await registerAndLogin(emailA, 'Analytics Admin A');
    const userB = await registerAndLogin(emailB, 'Analytics User B');
    userBId = userB.userId;
    userBToken = userB.token;

    await prisma.user.update({
      where: { id: userA.userId },
      data: { role: UserRole.ADMIN },
    });
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailA, password })
      .expect(200);
    adminToken = adminLogin.body.data.accessToken as string;

    const walletAId = await registerAndVerifyWallet(adminToken, Keypair.random());
    const walletBId = await registerAndVerifyWallet(userBToken, Keypair.random());

    const portfolioAResponse = await request(app.getHttpServer())
      .post('/api/v1/portfolios')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Analytics Portfolio A ${suffix}`, baseCurrency: 'USD' })
      .expect(201);
    portfolioAId = portfolioAResponse.body.data.id as string;

    const portfolioBResponse = await request(app.getHttpServer())
      .post('/api/v1/portfolios')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ name: `Analytics Portfolio B ${suffix}`, baseCurrency: 'USD' })
      .expect(201);
    portfolioBId = portfolioBResponse.body.data.id as string;

    const linkedStrategyResponse = await request(app.getHttpServer())
      .post('/api/v1/strategies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: `Linked Strategy ${suffix}`,
        slug: `linked-strategy-${suffix}`,
        category: 'core',
        status: StrategyStatus.ACTIVE,
      })
      .expect(201);
    linkedStrategyId = linkedStrategyResponse.body.data.id as string;
    createdStrategyIds.push(linkedStrategyId);

    const vaultA1Response = await request(app.getHttpServer())
      .post('/api/v1/vaults')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Analytics Vault A1',
        portfolioId: portfolioAId,
        strategyId: linkedStrategyId,
      })
      .expect(201);
    vaultA1Id = vaultA1Response.body.data.id as string;

    const vaultA2Response = await request(app.getHttpServer())
      .post('/api/v1/vaults')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Analytics Vault A2', portfolioId: portfolioAId })
      .expect(201);
    vaultA2Id = vaultA2Response.body.data.id as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/vaults/${vaultA2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PAUSED' })
      .expect(200);

    const vaultB1Response = await request(app.getHttpServer())
      .post('/api/v1/vaults')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ name: 'Analytics Vault B1', portfolioId: portfolioBId })
      .expect(201);
    vaultB1Id = vaultB1Response.body.data.id as string;

    const assetA = await prisma.asset.create({
      data: {
        symbol: assetSymbolA,
        name: 'Analytics Asset A',
        assetType: AssetType.STELLAR_CREDIT,
        issuer: Keypair.random().publicKey(),
        network: 'testnet',
        decimals: 7,
        isActive: true,
      },
    });
    assetAId = assetA.id;
    createdAssetIds.push(assetA.id);

    const assetB = await prisma.asset.create({
      data: {
        symbol: assetSymbolB,
        name: 'Analytics Asset B',
        assetType: AssetType.STELLAR_CREDIT,
        issuer: Keypair.random().publicKey(),
        network: 'testnet',
        decimals: 7,
        isActive: true,
      },
    });
    assetBId = assetB.id;
    createdAssetIds.push(assetB.id);

    await prisma.deposit.createMany({
      data: [
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA1Id,
          assetId: assetAId,
          amount: '10',
          status: TransferStatus.CONFIRMED,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA1Id,
          assetId: assetAId,
          amount: '5',
          status: TransferStatus.CONFIRMED,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA1Id,
          assetId: assetAId,
          amount: '4',
          status: TransferStatus.PENDING,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA1Id,
          assetId: assetAId,
          amount: '1',
          status: TransferStatus.FAILED,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA2Id,
          assetId: assetBId,
          amount: '2',
          status: TransferStatus.CONFIRMED,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: null,
          assetId: assetAId,
          amount: '7',
          status: TransferStatus.CONFIRMED,
        },
        {
          userId: userBId,
          walletId: walletBId,
          vaultId: vaultB1Id,
          assetId: assetAId,
          amount: '100',
          status: TransferStatus.CONFIRMED,
        },
      ],
    });

    await prisma.withdrawal.createMany({
      data: [
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA1Id,
          assetId: assetAId,
          amount: '3',
          status: TransferStatus.CONFIRMED,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA1Id,
          assetId: assetAId,
          amount: '2',
          status: TransferStatus.AUTHORIZED,
        },
        {
          userId: userA.userId,
          walletId: walletAId,
          vaultId: vaultA2Id,
          assetId: assetBId,
          amount: '9',
          status: TransferStatus.FAILED,
        },
      ],
    });

    await prisma.transaction.createMany({
      data: [
        {
          userId: userA.userId,
          type: TransactionType.TRANSFER,
          status: TransactionStatus.CONFIRMED,
          amount: '20',
          assetSymbol: 'XLM',
        },
        {
          userId: userA.userId,
          type: TransactionType.FEE,
          status: TransactionStatus.PENDING,
          amount: '5',
          assetSymbol: 'XLM',
        },
        {
          userId: userBId,
          type: TransactionType.DEPOSIT,
          status: TransactionStatus.CONFIRMED,
          amount: '1',
          assetSymbol: 'XLM',
        },
      ],
    });
  });

  afterAll(async () => {
    try {
      if (createdUserIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.deposit.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.withdrawal.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (createdAssetIds.length > 0) {
        await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } });
      }
      if (createdStrategyIds.length > 0) {
        await prisma.strategy.deleteMany({ where: { id: { in: createdStrategyIds } } });
      }
    } finally {
      await app.close();
    }
  });

  describe('Strategies', () => {
    it('requires authentication and admin role for strategy mutations', async () => {
      await request(app.getHttpServer()).get('/api/v1/strategies').expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/strategies')
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ name: 'Not Allowed' })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/v1/strategies/${randomUUID()}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ name: 'Not Allowed' })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/strategies/${randomUUID()}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(403);
    });

    it('validates and supports admin strategy catalog CRUD', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/strategies')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: '   ' })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('Strategy name must not be empty');
        });

      await request(app.getHttpServer())
        .post('/api/v1/strategies')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Bad Slug', slug: 'Bad Slug' })
        .expect(400);

      const slug = `phase6-strategy-${suffix}`;
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/strategies')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Phase Six Strategy',
          slug,
          description: 'Strategy created through the API',
          category: 'growth',
        })
        .expect(201);
      const strategyId = createResponse.body.data.id as string;
      createdStrategyIds.push(strategyId);
      expect(createResponse.body.data).toMatchObject({
        id: strategyId,
        name: 'Phase Six Strategy',
        slug,
        description: 'Strategy created through the API',
        category: 'growth',
        status: StrategyStatus.DRAFT,
      });

      const duplicate = await request(app.getHttpServer())
        .post('/api/v1/strategies')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Duplicate', slug })
        .expect(409);
      expect(duplicate.body.message).toBe('A strategy with this slug already exists');

      const listResponse = await request(app.getHttpServer())
        .get('/api/v1/strategies')
        .query({ status: 'DRAFT', category: 'growth' })
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(listResponse.body.data).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: strategyId, slug })]),
      );

      const getResponse = await request(app.getHttpServer())
        .get(`/api/v1/strategies/${strategyId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(getResponse.body.data.id).toBe(strategyId);

      const updateResponse = await request(app.getHttpServer())
        .patch(`/api/v1/strategies/${strategyId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Phase Six Income',
          description: null,
          category: 'income',
          status: StrategyStatus.ACTIVE,
        })
        .expect(200);
      expect(updateResponse.body.data).toMatchObject({
        id: strategyId,
        name: 'Phase Six Income',
        description: null,
        category: 'income',
        status: StrategyStatus.ACTIVE,
      });

      const activeList = await request(app.getHttpServer())
        .get('/api/v1/strategies')
        .query({ status: 'ACTIVE', category: 'income' })
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(activeList.body.data).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: strategyId })]),
      );

      await request(app.getHttpServer())
        .patch(`/api/v1/strategies/${strategyId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: null })
        .expect(400);

      const deleteResponse = await request(app.getHttpServer())
        .delete(`/api/v1/strategies/${strategyId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(deleteResponse.body.data.id).toBe(strategyId);

      await request(app.getHttpServer())
        .get(`/api/v1/strategies/${strategyId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);
    });
  });

  describe('Analytics', () => {
    it('requires authentication and validates portfolio IDs', async () => {
      await request(app.getHttpServer()).get('/api/v1/analytics/overview').expect(401);
      await request(app.getHttpServer())
        .get('/api/v1/analytics/portfolios/not-a-uuid')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);
    });

    it('returns portfolio analytics scoped to owned vault-linked transfers', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/analytics/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body.data).toMatchObject({
        portfolio: {
          id: portfolioAId,
          baseCurrency: 'USD',
        },
        vaults: {
          total: 2,
          byStatus: {
            ACTIVE: 1,
            PAUSED: 1,
            CLOSED: 0,
          },
          linkedStrategyCount: 1,
        },
        lifecycle: {
          deposits: {
            total: 5,
            byStatus: {
              CONFIRMED: 3,
              PENDING: 1,
              FAILED: 1,
              CANCELLED: 0,
            },
          },
          withdrawals: {
            total: 3,
            byStatus: {
              CONFIRMED: 1,
              AUTHORIZED: 1,
              FAILED: 1,
            },
          },
        },
        confirmedNetUnits: [
          {
            assetId: assetAId,
            symbol: assetSymbolA,
            name: 'Analytics Asset A',
            assetType: AssetType.STELLAR_CREDIT,
            network: 'testnet',
            decimals: 7,
            confirmedDeposits: '15',
            confirmedWithdrawals: '3',
            netUnits: '12',
          },
          {
            assetId: assetBId,
            symbol: assetSymbolB,
            name: 'Analytics Asset B',
            assetType: AssetType.STELLAR_CREDIT,
            network: 'testnet',
            decimals: 7,
            confirmedDeposits: '2',
            confirmedWithdrawals: '0',
            netUnits: '2',
          },
        ],
        limitations: expect.arrayContaining([
          expect.stringContaining('No market prices'),
          expect.stringContaining('Transaction intents are not linked'),
        ]),
      });
      expect(response.body.data).not.toHaveProperty('valuation');

      await request(app.getHttpServer())
        .get(`/api/v1/analytics/portfolios/${portfolioAId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .get(`/api/v1/analytics/portfolios/${portfolioBId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('returns user lifecycle overview across persisted deposits, withdrawals, and transactions', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/analytics/overview')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body.data).toMatchObject({
        scope: 'USER',
        lifecycle: {
          deposits: {
            total: 6,
            byStatus: {
              CONFIRMED: 4,
              PENDING: 1,
              FAILED: 1,
            },
          },
          withdrawals: {
            total: 3,
            byStatus: {
              CONFIRMED: 1,
              AUTHORIZED: 1,
              FAILED: 1,
            },
          },
          transactions: {
            total: 2,
            byStatus: {
              CONFIRMED: 1,
              PENDING: 1,
              SUBMITTED: 0,
            },
            byType: {
              TRANSFER: 1,
              FEE: 1,
              DEPOSIT: 0,
            },
          },
        },
        confirmedNetUnits: [
          {
            assetId: assetAId,
            symbol: assetSymbolA,
            confirmedDeposits: '22',
            confirmedWithdrawals: '3',
            netUnits: '19',
          },
          {
            assetId: assetBId,
            symbol: assetSymbolB,
            confirmedDeposits: '2',
            confirmedWithdrawals: '0',
            netUnits: '2',
          },
        ],
        limitations: expect.arrayContaining([expect.stringContaining('No market prices')]),
      });
      expect(response.body.data).not.toHaveProperty('valuation');

      const otherUserOverview = await request(app.getHttpServer())
        .get('/api/v1/analytics/overview')
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(otherUserOverview.body.data.lifecycle.deposits).toMatchObject({
        total: 1,
        byStatus: { CONFIRMED: 1 },
      });
      expect(otherUserOverview.body.data.lifecycle.transactions).toMatchObject({
        total: 1,
        byStatus: { CONFIRMED: 1 },
        byType: { DEPOSIT: 1 },
      });
      expect(otherUserOverview.body.data.confirmedNetUnits).toEqual([
        expect.objectContaining({
          assetId: assetAId,
          confirmedDeposits: '100',
          confirmedWithdrawals: '0',
          netUnits: '100',
        }),
      ]);
    });
  });
});
