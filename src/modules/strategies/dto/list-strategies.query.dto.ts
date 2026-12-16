import { ApiPropertyOptional } from '@nestjs/swagger';
import { StrategyStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class ListStrategiesQueryDto {
  @ApiPropertyOptional({ enum: StrategyStatus })
  @IsOptional()
  @IsEnum(StrategyStatus)
  status?: StrategyStatus;

  @ApiPropertyOptional({ example: 'fixed-income' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;
}
