import { Module } from '@nestjs/common';
import { StellarModule } from '../../blockchain/stellar/stellar.module';
import { RiskModule } from '../../risk/risk.module';
import { AuditModule } from '../audit/audit.module';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';

@Module({
  imports: [AuditModule, StellarModule, RiskModule],
  controllers: [TransactionsController],
  providers: [TransactionsService],
  exports: [TransactionsService],
})
export class TransactionsModule {}
