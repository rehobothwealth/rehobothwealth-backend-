import { Module } from '@nestjs/common';
import { StellarModule } from '../../blockchain/stellar/stellar.module';
import { RiskModule } from '../../risk/risk.module';
import { AuditModule } from '../audit/audit.module';
import { WithdrawalsController } from './withdrawals.controller';
import { WithdrawalsService } from './withdrawals.service';

@Module({
  imports: [AuditModule, StellarModule, RiskModule],
  controllers: [WithdrawalsController],
  providers: [WithdrawalsService],
  exports: [WithdrawalsService],
})
export class WithdrawalsModule {}
