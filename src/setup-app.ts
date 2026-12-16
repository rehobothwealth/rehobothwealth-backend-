import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { requestIdMiddleware } from './common/middleware/request-id.middleware';

export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('RehobothWealth API')
    .setDescription(
      'AI-powered decentralized wealth management platform on Stellar and Soroban. Phase 7 adds a role-enforced compliance case workflow and admin-only audit-log querying, filtering, and CSV export on top of strategy catalog/analytics, asynchronous Horizon reconciliation workers, in-app notifications, deterministic risk-policy validation, explicit authorization, deposit/withdrawal workflows, transaction lifecycle transitions, Horizon reconciliation and admin risk-limit management; unimplemented integrations are documented as such.',
    )
    .setVersion('0.7.0')
    .addBearerAuth()
    .addTag('auth', 'Email/password and Stellar wallet authentication')
    .addTag('users', 'Authenticated user profile')
    .addTag('wallets', 'Stellar wallet registration and SEP-53 ownership verification')
    .addTag('assets', 'Asset reference catalog (admin-managed mutations)')
    .addTag('portfolios', 'User-owned portfolios')
    .addTag(
      'transactions',
      'User-owned transaction intents with authorization, client-submitted hash and Horizon reconciliation',
    )
    .addTag('deposits', 'User-owned deposit intents with Horizon payment reconciliation')
    .addTag(
      'withdrawals',
      'User-owned withdrawal intents with risk authorization and Horizon reconciliation',
    )
    .addTag('risk', 'Deterministic risk limits (admin-managed)')
    .addTag('notifications', 'User-owned in-app notifications and read state')
    .addTag('vaults', 'User-owned vaults linked to portfolios and strategies')
    .addTag('strategies', 'Global strategy catalog (admin-managed mutations)')
    .addTag(
      'analytics',
      'User-scoped lifecycle analytics and confirmed net asset units without price conversion',
    )
    .addTag('compliance', 'User-owned compliance cases with reviewer-controlled status workflow')
    .addTag('audit-logs', 'Admin-only audit-log querying, filtering, and CSV export')
    .addTag('health', 'Application and dependency health')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });
}

export function configureApp(app: INestApplication): void {
  const configService = app.get(ConfigService);
  const apiPrefix = configService.getOrThrow<string>('app.apiPrefix');

  app.setGlobalPrefix(apiPrefix);
  app.use(requestIdMiddleware);

  const corsOrigins = configService.getOrThrow<string[]>('app.corsOrigins');
  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (configService.getOrThrow<boolean>('app.swaggerEnabled')) {
    setupSwagger(app);
  }
}
