import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { AMOUNT_ERROR_MESSAGE, AMOUNT_PATTERN } from '../../common/constants/amount.constants';
import { RiskLimitScope, RiskMetric } from '../risk.constants';

export class CreateRiskLimitDto {
  @ApiProperty({ enum: RiskLimitScope, example: RiskLimitScope.GLOBAL })
  @IsEnum(RiskLimitScope)
  scope!: RiskLimitScope;

  @ApiPropertyOptional({
    description:
      'User UUID to scope the limit to; required for USER scope and forbidden for GLOBAL',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  scopeId?: string;

  @ApiProperty({ enum: RiskMetric, example: RiskMetric.MAX_WITHDRAWAL_AMOUNT })
  @IsEnum(RiskMetric)
  metric!: RiskMetric;

  @ApiProperty({
    description: 'Positive decimal threshold with up to 10 fractional digits',
    example: '2500',
  })
  @IsString()
  @MaxLength(40)
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_ERROR_MESSAGE.replace('amount', 'threshold') })
  threshold!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
