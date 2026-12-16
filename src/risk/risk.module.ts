import { Module } from '@nestjs/common';
import { AuditModule } from '../modules/audit/audit.module';
import { RiskController } from './risk.controller';
import { RiskEngineService } from './risk-engine.service';
import { RiskLimitsService } from './risk-limits.service';

@Module({
  imports: [AuditModule],
  controllers: [RiskController],
  providers: [RiskEngineService, RiskLimitsService],
  exports: [RiskEngineService, RiskLimitsService],
})
export class RiskModule {}
