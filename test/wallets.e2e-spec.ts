import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Wallets (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const password = 'correct-horse-battery-staple';
  const primaryEmail = `wallets-primary-${Date.now()}@example.com`;
  const secondaryEmail = `wallets-secondary-${Date.now()}@example.com`;

  let primaryUserId: string;
  let primaryToken: string;
  let secondaryUserId: string;
  let secondaryToken: string;
  let walletId: string;

  const primaryKeypair = Keypair.random();
  const secondaryKeypair = Keypair.random();
  const attackerKeypair = Keypair.random();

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

    const primary = await registerAndLogin(primaryEmail, 'Wallet Primary');
    primaryUserId = primary.userId;
    primaryToken = primary.token;

    const secondary = await registerAndLogin(secondaryEmail, 'Wallet Secondary');
    secondaryUserId = secondary.userId;
    secondaryToken = secondary.token;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  it('requires authentication for wallet endpoints', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/wallets').expect(401);
    expect(response.body).toMatchObject({ success: false, statusCode: 401 });
  });

  it('registers a wallet as unverified and rejects invalid addresses or private keys', async () => {
    const invalidAddress = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ address: 'not-a-stellar-address', label: 'Invalid' })
      .expect(400);

    expect(invalidAddress.body).toMatchObject({
      success: false,
      statusCode: 400,
      message: 'Invalid Stellar public key',
    });

    const secretAddress = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ address: primaryKeypair.secret(), label: 'Secret' })
      .expect(400);

    expect(secretAddress.body.message).toBe('Invalid Stellar public key');

    const secretField = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({
        address: primaryKeypair.publicKey(),
        label: 'Primary',
        secretKey: primaryKeypair.secret(),
      })
      .expect(400);

    expect(secretField.body.success).toBe(false);

    const response = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ address: primaryKeypair.publicKey(), label: 'Primary' })
      .expect(201);

    expect(response.body.success).toBe(true);
    expect(response.body.data).toMatchObject({
      userId: primaryUserId,
      address: primaryKeypair.publicKey(),
      label: 'Primary',
      verified: false,
      verifiedAt: null,
    });
    expect(JSON.stringify(response.body)).not.toContain(primaryKeypair.secret());
    walletId = response.body.data.id;

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${secondaryToken}`)
      .send({ address: primaryKeypair.publicKey() })
      .expect(409);

    expect(duplicate.body).toMatchObject({
      success: false,
      statusCode: 409,
      message: 'Wallet address is already registered',
    });
  });

  it('enforces wallet ownership for reads, challenges and verification', async () => {
    const primaryList = await request(app.getHttpServer())
      .get('/api/v1/wallets')
      .set('Authorization', `Bearer ${primaryToken}`)
      .expect(200);

    expect(primaryList.body.data).toEqual([
      expect.objectContaining({ id: walletId, address: primaryKeypair.publicKey() }),
    ]);

    const secondaryList = await request(app.getHttpServer())
      .get('/api/v1/wallets')
      .set('Authorization', `Bearer ${secondaryToken}`)
      .expect(200);

    expect(secondaryList.body.data).toEqual([]);

    await request(app.getHttpServer())
      .get(`/api/v1/wallets/${walletId}`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/wallets/${walletId}`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/challenge`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .send({ challengeId: randomUUID(), signature: 'AAAA' })
      .expect(404);

    await request(app.getHttpServer())
      .get('/api/v1/wallets/not-a-uuid')
      .set('Authorization', `Bearer ${primaryToken}`)
      .expect(400);
  });

  it('verifies wallet ownership with a SEP-53 signature and consumes the challenge', async () => {
    const challengeResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/challenge`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .expect(201);

    const { challengeId, message, nonce, expiresAt } = challengeResponse.body.data as {
      challengeId: string;
      message: string;
      nonce: string;
      expiresAt: string;
    };

    expect(challengeId).toEqual(expect.any(String));
    expect(message).toContain(primaryKeypair.publicKey());
    expect(message).toContain('Network: testnet');
    expect(message).toContain(`Nonce: ${nonce}`);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());

    const invalidSignature = Buffer.from(attackerKeypair.signMessage(message)).toString('base64');
    const invalidResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ challengeId, signature: invalidSignature })
      .expect(400);

    expect(invalidResponse.body).toMatchObject({
      success: false,
      statusCode: 400,
      message: 'Invalid wallet signature',
    });

    const malformedSignature = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ challengeId, signature: 'not-base64' })
      .expect(400);

    expect(malformedSignature.body.message).toBe('Invalid wallet signature');

    const stillUnverified = await request(app.getHttpServer())
      .get(`/api/v1/wallets/${walletId}`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .expect(200);
    expect(stillUnverified.body.data.verified).toBe(false);

    const signature = Buffer.from(primaryKeypair.signMessage(message)).toString('base64');
    const verifyResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ challengeId, signature })
      .expect(200);

    expect(verifyResponse.body.data).toMatchObject({
      id: walletId,
      verified: true,
      verifiedAt: expect.any(String),
    });
    expect(verifyResponse.body.data.verifiedAt).not.toBeNull();

    const replay = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .send({ challengeId, signature })
      .expect(409);

    expect(replay.body.message).toBe('Wallet is already verified');

    const newChallenge = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/challenge`)
      .set('Authorization', `Bearer ${primaryToken}`)
      .expect(409);

    expect(newChallenge.body.message).toBe('Wallet is already verified');

    const auditLog = await prisma.auditLog.findFirst({
      where: { userId: primaryUserId, action: 'wallet.verified', entityId: walletId },
    });
    expect(auditLog).not.toBeNull();
  });

  it('rejects expired challenges and verifies a second user-owned wallet', async () => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${secondaryToken}`)
      .send({ address: secondaryKeypair.publicKey(), label: 'Secondary' })
      .expect(201);
    const secondaryWalletId = registerResponse.body.data.id as string;

    const challengeResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${secondaryWalletId}/challenge`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .expect(201);
    const { challengeId, message } = challengeResponse.body.data as {
      challengeId: string;
      message: string;
    };

    await prisma.walletVerificationChallenge.update({
      where: { id: challengeId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const signature = Buffer.from(secondaryKeypair.signMessage(message)).toString('base64');
    const expiredResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${secondaryWalletId}/verify`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .send({ challengeId, signature })
      .expect(400);

    expect(expiredResponse.body.message).toBe('Verification challenge has expired');

    const unverified = await request(app.getHttpServer())
      .get(`/api/v1/wallets/${secondaryWalletId}`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .expect(200);
    expect(unverified.body.data.verified).toBe(false);

    const freshChallenge = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${secondaryWalletId}/challenge`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .expect(201);

    const freshSignature = Buffer.from(
      secondaryKeypair.signMessage(freshChallenge.body.data.message),
    ).toString('base64');

    const verifiedResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${secondaryWalletId}/verify`)
      .set('Authorization', `Bearer ${secondaryToken}`)
      .send({
        challengeId: freshChallenge.body.data.challengeId,
        signature: freshSignature,
      })
      .expect(200);

    expect(verifiedResponse.body.data).toMatchObject({
      id: secondaryWalletId,
      userId: secondaryUserId,
      verified: true,
    });
  });
});
