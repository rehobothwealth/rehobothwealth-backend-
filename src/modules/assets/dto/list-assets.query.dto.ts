import { ApiPropertyOptional } from '@nestjs/swagger';
import { AssetType } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class ListAssetsQueryDto {
  @ApiPropertyOptional({ example: 'USDC' })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  symbol?: string;

  @ApiPropertyOptional({ example: 'testnet' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  network?: string;

  @ApiPropertyOptional({ enum: AssetType })
  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;
}
