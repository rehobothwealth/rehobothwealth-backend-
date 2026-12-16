import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AMOUNT_ERROR_MESSAGE, AMOUNT_PATTERN } from '../constants/amount.constants';

export function normalizePositiveAmount(value: string): string {
  const amount = value.trim();
  if (!AMOUNT_PATTERN.test(amount) || new Prisma.Decimal(amount).lte(0)) {
    throw new BadRequestException(AMOUNT_ERROR_MESSAGE);
  }
  return amount;
}
