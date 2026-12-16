import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterWalletDto {
  @ApiProperty({
    description: 'Stellar Ed25519 public key (G...)',
    example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  address!: string;

  @ApiPropertyOptional({ example: 'Main Stellar wallet', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  label?: string;
}
