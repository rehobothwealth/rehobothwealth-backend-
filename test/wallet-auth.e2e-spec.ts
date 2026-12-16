import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Wallet authentication (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const usedAddresses: string[] = [];
  const password = 'correct-horse-battery-staple';

  const walletUserKeypair = Keypair.random();
  const linkedWalletKeypair = Keypair.random();
  const suspendedWalletKeypair = Keypair.random();
  const expiredChallengeKeypair = Keypair.random();
  const supersededChallengeKeypair = Keypair.random();
  const attackerKeypair = Keypair.random();

  const createChallenge = async (address: string) => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/challenge')
      .send({ address })
      .expect(201);
    return response.body.data as {
      challengeId: string;
      address: string;
      message: string;
      nonce: string;
      expiresAt: string;
    };
  };

  const signMessage = (keypair: Keypair, message: string) =>
    Buffer.from(keypair.signMessage(message)).toString('base64');

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    usedAddresses.push(
      walletUserKeypair.publicKey(),
      linkedWalletKeypair.publicKey(),
      suspendedWalletKeypair.publicKey(),
      expiredChallengeKeypair.publicKey(),
      supersededChallengeKeypair.publicKey(),
    );
  });

  afterAll(async () => {
    if (usedAddresses.length > 0) {
      await prisma.walletAuthChallenge.deleteMany({
        where: { address: { in: usedAddresses } },
      });
    }
    await prisma.auditLog.deleteMany({
      where: { action: 'auth.wallet_login_failed', entityType: 'wallet' },
    });
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  it('validates challenge requests and rejects invalid or secret addresses', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/challenge')
      .send({ address: 'not-a-stellar-address' })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Invalid Stellar public key');
      });

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/challenge')
      .send({ address: walletUserKeypair.secret() })
      .expect(400);

    const challenge = await createChallenge(walletUserKeypair.publicKey());
    expect(challenge).toMatchObject({
      address: walletUserKeypair.publicKey(),
      challengeId: expect.any(String),
      nonce: expect.any(String),
    });
    expect(challenge.message).toContain(walletUserKeypair.publicKey());
    expect(challenge.message).toContain('Network: testnet');
    expect(challenge.message).toContain(`Nonce: ${challenge.nonce}`);
    expect(new Date(challenge.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects invalid signatures and mismatched challenges without consuming the challenge', async () => {
    const challenge = await createChallenge(walletUserKeypair.publicKey());

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: walletUserKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(attackerKeypair, challenge.message),
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Invalid wallet signature');
      });

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: walletUserKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: 'not-base64',
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Invalid wallet signature');
      });

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: attackerKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(attackerKeypair, challenge.message),
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Authentication challenge not found for this wallet address');
      });

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: walletUserKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(walletUserKeypair, challenge.message),
        displayName: '   ',
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('displayName must not be empty');
      });

    const failedAudit = await prisma.auditLog.findFirst({
      where: { action: 'auth.wallet_login_failed', entityType: 'wallet' },
    });
    expect(failedAudit).not.toBeNull();

    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: walletUserKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(walletUserKeypair, challenge.message),
        displayName: '  Wallet Only  ',
      })
      .expect(200);

    expect(loginResponse.body.data).toMatchObject({
      accessToken: expect.any(String),
      tokenType: 'Bearer',
      user: {
        email: null,
        displayName: 'Wallet Only',
        role: 'USER',
        status: 'ACTIVE',
      },
      wallet: {
        address: walletUserKeypair.publicKey(),
        label: null,
        verified: true,
        verifiedAt: expect.any(String),
      },
    });
    expect(JSON.stringify(loginResponse.body)).not.toContain(walletUserKeypair.secret());

    const userId = loginResponse.body.data.user.id as string;
    createdUserIds.push(userId);
    const token = loginResponse.body.data.accessToken as string;
    const walletId = loginResponse.body.data.wallet.id as string;

    const meResponse = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(meResponse.body.data).toMatchObject({
      id: userId,
      email: null,
      displayName: 'Wallet Only',
    });
    expect(meResponse.body.data.passwordHash).toBeUndefined();

    const walletsResponse = await request(app.getHttpServer())
      .get('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(walletsResponse.body.data).toEqual([
      expect.objectContaining({
        id: walletId,
        address: walletUserKeypair.publicKey(),
        verified: true,
      }),
    ]);

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: walletUserKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(walletUserKeypair, challenge.message),
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Authentication challenge has already been used');
      });

    const nextChallenge = await createChallenge(walletUserKeypair.publicKey());
    const repeatLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: walletUserKeypair.publicKey(),
        challengeId: nextChallenge.challengeId,
        signature: signMessage(walletUserKeypair, nextChallenge.message),
        displayName: 'Ignored Name',
      })
      .expect(200);

    expect(repeatLogin.body.data.user).toMatchObject({
      id: userId,
      email: null,
      displayName: 'Wallet Only',
    });
    expect(repeatLogin.body.data.wallet.id).toBe(walletId);

    const loginAudit = await prisma.auditLog.findFirst({
      where: { userId, action: 'auth.wallet_login' },
    });
    expect(loginAudit).not.toBeNull();
    const verifiedAudit = await prisma.auditLog.findFirst({
      where: { userId, action: 'wallet.verified', entityId: walletId },
    });
    expect(verifiedAudit).not.toBeNull();
  });

  it('marks an existing unverified wallet as verified and logs into its owner', async () => {
    const email = `wallet-auth-linked-${Date.now()}@example.com`;
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, displayName: 'Linked User' })
      .expect(201);
    const userId = registerResponse.body.data.id as string;
    createdUserIds.push(userId);

    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const token = loginResponse.body.data.accessToken as string;

    const walletResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: linkedWalletKeypair.publicKey(), label: 'Linked' })
      .expect(201);
    expect(walletResponse.body.data.verified).toBe(false);

    const challenge = await createChallenge(linkedWalletKeypair.publicKey());
    const walletLoginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: linkedWalletKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(linkedWalletKeypair, challenge.message),
      })
      .expect(200);

    expect(walletLoginResponse.body.data.user).toMatchObject({
      id: userId,
      email,
      displayName: 'Linked User',
    });
    expect(walletLoginResponse.body.data.wallet).toMatchObject({
      id: walletResponse.body.data.id,
      verified: true,
      verifiedAt: expect.any(String),
    });

    const verifyAudit = await prisma.auditLog.findFirst({
      where: {
        userId,
        action: 'wallet.verified',
        entityId: walletResponse.body.data.id,
      },
    });
    expect(verifyAudit).not.toBeNull();
    expect(verifyAudit?.metadata).toMatchObject({ method: 'wallet_auth' });

    const nextChallenge = await createChallenge(linkedWalletKeypair.publicKey());
    const secondLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: linkedWalletKeypair.publicKey(),
        challengeId: nextChallenge.challengeId,
        signature: signMessage(linkedWalletKeypair, nextChallenge.message),
      })
      .expect(200);

    expect(secondLogin.body.data.user.id).toBe(userId);
    expect(secondLogin.body.data.wallet.verified).toBe(true);
  });

  it('rejects login for a suspended wallet account', async () => {
    const initialChallenge = await createChallenge(suspendedWalletKeypair.publicKey());
    const initialLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: suspendedWalletKeypair.publicKey(),
        challengeId: initialChallenge.challengeId,
        signature: signMessage(suspendedWalletKeypair, initialChallenge.message),
      })
      .expect(200);
    const userId = initialLogin.body.data.user.id as string;
    createdUserIds.push(userId);

    await prisma.user.update({
      where: { id: userId },
      data: { status: 'SUSPENDED' },
    });

    const challenge = await createChallenge(suspendedWalletKeypair.publicKey());
    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: suspendedWalletKeypair.publicKey(),
        challengeId: challenge.challengeId,
        signature: signMessage(suspendedWalletKeypair, challenge.message),
      })
      .expect(403)
      .expect((res) => {
        expect(res.body.message).toBe('Account is not active');
      });
  });

  it('rejects expired and superseded challenges', async () => {
    const expiredChallenge = await createChallenge(expiredChallengeKeypair.publicKey());
    await prisma.walletAuthChallenge.update({
      where: { id: expiredChallenge.challengeId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: expiredChallengeKeypair.publicKey(),
        challengeId: expiredChallenge.challengeId,
        signature: signMessage(expiredChallengeKeypair, expiredChallenge.message),
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Authentication challenge has expired');
      });

    const firstChallenge = await createChallenge(supersededChallengeKeypair.publicKey());
    await createChallenge(supersededChallengeKeypair.publicKey());

    await request(app.getHttpServer())
      .post('/api/v1/auth/wallet/login')
      .send({
        address: supersededChallengeKeypair.publicKey(),
        challengeId: firstChallenge.challengeId,
        signature: signMessage(supersededChallengeKeypair, firstChallenge.message),
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Authentication challenge has already been used');
      });
  });
});
