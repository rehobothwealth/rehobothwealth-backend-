import 'dotenv/config';
import { PrismaClient, StrategyStatus, UserRole, AssetType } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function seedReferenceAssets() {
  const network = process.env.STELLAR_NETWORK ?? 'testnet';

  const xlm = await prisma.asset.findFirst({
    where: { symbol: 'XLM', issuer: null, network },
  });

  if (!xlm) {
    await prisma.asset.create({
      data: {
        symbol: 'XLM',
        name: 'Stellar Lumens',
        assetType: AssetType.NATIVE,
        network,
        decimals: 7,
      },
    });
  }
}

async function seedStrategies() {
  const strategies = [
    {
      slug: 'stable-yield',
      name: 'Stable Yield',
      description: 'Placeholder strategy record for a future low-volatility yield mandate.',
      category: 'fixed-income',
      status: StrategyStatus.DRAFT,
    },
    {
      slug: 'stellar-liquidity',
      name: 'Stellar Liquidity',
      description: 'Placeholder strategy record for a future Stellar DEX liquidity mandate.',
      category: 'liquidity',
      status: StrategyStatus.DRAFT,
    },
  ];

  for (const strategy of strategies) {
    await prisma.strategy.upsert({
      where: { slug: strategy.slug },
      update: {
        name: strategy.name,
        description: strategy.description,
        category: strategy.category,
      },
      create: strategy,
    });
  }
}

async function seedAdminUser() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;

  if (!email || !password) {
    console.log('Skipping admin seed: SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set.');
    return;
  }

  if (password.length < 12) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters.');
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.user.upsert({
    where: { email },
    update: { role: UserRole.ADMIN },
    create: {
      email,
      passwordHash,
      displayName: 'Development Admin',
      role: UserRole.ADMIN,
    },
  });

  console.log(`Admin seed ensured for ${email}.`);
}

async function main() {
  await seedReferenceAssets();
  await seedStrategies();
  await seedAdminUser();
  console.log('Seed completed.');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
