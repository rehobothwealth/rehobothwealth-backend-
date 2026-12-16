import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { AMOUNT_ERROR_MESSAGE, AMOUNT_PATTERN } from '../../../common/constants/amount.constants';

export class CreateDepositDto {
  @ApiProperty({ description: 'Verified wallet owned by the authenticated user', format: 'uuid' })
  @IsUUID()
  walletId!: string;

  @ApiProperty({ description: 'Active catalog asset', format: 'uuid' })
  @IsUUID()
  assetId!: string;

  @ApiProperty({
    description: 'Positive deposit amount with up to 10 fractional digits',
    example: '150.25',
  })
  @IsString()
  @MaxLength(40)
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_ERROR_MESSAGE })
  amount!: string;

  @ApiPropertyOptional({ description: 'Owned vault to link', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vaultId?: string;
}
