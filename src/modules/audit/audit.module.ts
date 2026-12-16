import { Module } from '@nestjs/common';
import { AuditLogQueryService } from './audit-log-query.service';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

@Module({
  controllers: [AuditController],
  providers: [AuditService, AuditLogQueryService],
  exports: [AuditService],
})
export class AuditModule {}
