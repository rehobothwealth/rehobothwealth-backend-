import { ApiPropertyOptional } from '@nestjs/swagger';
import { VaultStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class UpdateVaultDto {
  @ApiPropertyOptional({ example: 'Treasury Vault', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({
    description: 'Owned portfolio identifier; null unlinks the portfolio',
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  portfolioId?: string | null;

  @ApiPropertyOptional({
    description: 'Existing strategy identifier; null unlinks the strategy',
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  strategyId?: string | null;

  @ApiPropertyOptional({ enum: VaultStatus })
  @IsOptional()
  @IsEnum(VaultStatus)
  status?: VaultStatus;
}
