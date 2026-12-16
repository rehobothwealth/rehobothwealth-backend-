import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('RehobothWealth API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const uniqueEmail = `e2e-${Date.now()}@example.com`;
  const password = 'correct-horse-battery-staple';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  it('GET /api/v1/health reports app, database and redis as up', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.headers['x-request-id']).toBeDefined();
    expect(response.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        checks: {
          app: { status: 'up' },
          database: { status: 'up' },
          redis: { status: 'up' },
        },
      },
    });
  });

  it('loads the OpenAPI document', async () => {
    const response = await request(app.getHttpServer()).get('/api/docs-json').expect(200);

    expect(response.body.openapi).toBeDefined();
    expect(response.body.info.title).toBe('RehobothWealth API');
    expect(response.body.paths['/api/v1/health']).toBeDefined();
    expect(response.body.paths['/api/v1/auth/login']).toBeDefined();
  });

  it('registers, logs in and returns the authenticated profile', async () => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: uniqueEmail, password, displayName: 'E2E User' })
      .expect(201);

    expect(registerResponse.body.success).toBe(true);
    expect(registerResponse.body.data.email).toBe(uniqueEmail);
    expect(registerResponse.body.data.passwordHash).toBeUndefined();
    createdUserIds.push(registerResponse.body.data.id);

    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail, password })
      .expect(200);

    expect(loginResponse.body.data.accessToken).toEqual(expect.any(String));
    const accessToken: string = loginResponse.body.data.accessToken;

    const meResponse = await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(meResponse.body.data.email).toBe(uniqueEmail);
    expect(meResponse.body.data.displayName).toBe('E2E User');
    expect(meResponse.body.data.passwordHash).toBeUndefined();
  });

  it('rejects duplicate registration with 409', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: uniqueEmail, password })
      .expect(409);

    expect(response.body).toMatchObject({
      success: false,
      statusCode: 409,
      error: 'Conflict',
      message: 'Email is already registered',
    });
  });

  it('rejects unauthenticated profile access with the standard error format', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/users/me').expect(401);

    expect(response.body).toMatchObject({
      success: false,
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Missing bearer token',
      path: '/api/v1/users/me',
      requestId: expect.any(String),
    });
  });

  it('validates registration payloads with 400', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email', password: 'short' })
      .expect(400);

    expect(response.body.success).toBe(false);
    expect(Array.isArray(response.body.message)).toBe(true);
  });
});
