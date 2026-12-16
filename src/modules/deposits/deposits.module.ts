import { Module } from '@nestjs/common';
import { StellarModule } from '../../blockchain/stellar/stellar.module';
import { RiskModule } from '../../risk/risk.module';
import { AuditModule } from '../audit/audit.module';
import { DepositsController } from './deposits.controller';
import { DepositsService } from './deposits.service';

@Module({
  imports: [AuditModule, StellarModule, RiskModule],
  controllers: [DepositsController],
  providers: [DepositsService],
  exports: [DepositsService],
})
export class DepositsModule {}
