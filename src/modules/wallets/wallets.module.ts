import { Module } from '@nestjs/common';
import { StellarModule } from '../../blockchain/stellar/stellar.module';
import { AuditModule } from '../audit/audit.module';
import { WalletsController } from './wallets.controller';
import { WalletsService } from './wallets.service';

@Module({
  imports: [AuditModule, StellarModule],
  controllers: [WalletsController],
  providers: [WalletsService],
  exports: [WalletsService],
})
export class WalletsModule {}
