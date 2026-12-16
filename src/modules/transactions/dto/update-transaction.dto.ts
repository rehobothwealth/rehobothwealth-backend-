import { ApiPropertyOptional } from '@nestjs/swagger';
import { TransactionType } from '@prisma/client';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AMOUNT_PATTERN } from './create-transaction.dto';

export class UpdateTransactionDto {
  @ApiPropertyOptional({ enum: TransactionType })
  @IsOptional()
  @IsEnum(TransactionType)
  type?: TransactionType;

  @ApiPropertyOptional({
    description: 'Positive decimal amount with up to 10 fractional digits',
    example: '125.5000000',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(AMOUNT_PATTERN, {
    message: 'amount must be a positive decimal with up to 10 fractional digits',
  })
  amount?: string;

  @ApiPropertyOptional({ description: 'Asset symbol recorded on the transaction', example: 'XLM' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'assetSymbol must be alphanumeric' })
  assetSymbol?: string;

  @ApiPropertyOptional({
    description: 'Verified wallet owned by the authenticated user; null clears the wallet',
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  walletId?: string | null;

  @ApiPropertyOptional({
    description:
      'Source Stellar account matching a verified owned wallet; null clears wallet association',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  sourceAccount?: string | null;

  @ApiPropertyOptional({
    description: 'Destination Stellar account; null clears it',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  destinationAccount?: string | null;

  @ApiPropertyOptional({ maxLength: 256, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  memo?: string | null;

  @ApiPropertyOptional({
    description: 'Arbitrary JSON metadata; null clears it',
    type: 'object',
    additionalProperties: true,
    nullable: true,
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown> | null;
}
