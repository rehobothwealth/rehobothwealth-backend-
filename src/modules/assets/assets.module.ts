import { Module } from '@nestjs/common';
import { StellarModule } from '../../blockchain/stellar/stellar.module';
import { AuditModule } from '../audit/audit.module';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';

@Module({
  imports: [AuditModule, StellarModule],
  controllers: [AssetsController],
  providers: [AssetsService],
  exports: [AssetsService],
})
export class AssetsModule {}
