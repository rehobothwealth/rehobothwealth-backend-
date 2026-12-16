import { Prisma } from '@prisma/client';

export async function lockUserRisk(
  transaction: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${userId})::bigint)::text AS locked`;
}
