import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export const STELLAR_TX_HASH_PATTERN = /^[0-9a-fA-F]{64}$/;

export class SubmitStellarTxDto {
  @ApiProperty({
    description: '64-character hexadecimal Stellar transaction hash submitted by the client',
    example: 'a'.repeat(64),
  })
  @IsString()
  @Matches(STELLAR_TX_HASH_PATTERN, {
    message: 'stellarTxHash must be a 64-character hexadecimal Stellar transaction hash',
  })
  stellarTxHash!: string;
}
