import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TransactionType } from '@prisma/client';
import { AMOUNT_ERROR_MESSAGE, AMOUNT_PATTERN } from '../../../common/constants/amount.constants';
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

export { AMOUNT_PATTERN };

export class CreateTransactionDto {
  @ApiProperty({ enum: TransactionType, example: TransactionType.DEPOSIT })
  @IsEnum(TransactionType)
  type!: TransactionType;

  @ApiProperty({
    description: 'Positive decimal amount with up to 10 fractional digits',
    example: '125.5000000',
  })
  @IsString()
  @MaxLength(40)
  @Matches(AMOUNT_PATTERN, {
    message: AMOUNT_ERROR_MESSAGE,
  })
  amount!: string;

  @ApiProperty({ description: 'Asset symbol recorded on the transaction', example: 'XLM' })
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'assetSymbol must be alphanumeric' })
  assetSymbol!: string;

  @ApiPropertyOptional({
    description: 'Verified wallet owned by the authenticated user',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  walletId?: string;

  @ApiPropertyOptional({
    description:
      'Source Stellar account. Must match a verified wallet owned by the authenticated user.',
    example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  sourceAccount?: string;

  @ApiPropertyOptional({
    description: 'Destination Stellar account',
    example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  destinationAccount?: string;

  @ApiPropertyOptional({ maxLength: 256 })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  memo?: string;

  @ApiPropertyOptional({
    description: 'Arbitrary JSON metadata',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
